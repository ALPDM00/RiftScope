'use strict';

const https = require('https');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// 仅用于本机 LCU（127.0.0.1）的极简 WebSocket 客户端，零依赖。
// 支持文本帧、分片、ping/pong、close；服务端帧按规范不加掩码，客户端帧强制掩码。
class LcuSocket extends EventEmitter {
  constructor({ port, token, timeout = 6000 }) {
    super();
    this.port = port;
    this.token = token;
    this.timeout = timeout;
    this.socket = null;
    this.buf = Buffer.alloc(0);
    this.frag = null;
    this.req = null;
    this.closed = false;
  }

  connect() {
    const key = crypto.randomBytes(16).toString('base64');
    const auth = 'Basic ' + Buffer.from('riot:' + this.token).toString('base64');
    const req = https.request({
      host: '127.0.0.1',
      port: this.port,
      path: '/',
      method: 'GET',
      rejectUnauthorized: false, // 仅回环
      agent: false, // 必须新开连接：复用 keep-alive 池里的连接会被 LCU 拒绝（实测 HTTP 404）
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
        Authorization: auth,
      },
    });
    this.req = req;
    req.on('upgrade', (res, socket, head) => {
      if (this.closed) { try { socket.destroy(); } catch (_) {} return; }
      const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
      if (res.headers['sec-websocket-accept'] !== accept) {
        socket.destroy();
        this.emit('error', new Error('ws accept mismatch'));
        return;
      }
      this.socket = socket;
      socket.setNoDelay(true);
      socket.on('data', (chunk) => this._onData(chunk));
      socket.on('close', () => this._onClose());
      socket.on('error', (err) => { if (!this.closed) this.emit('error', err); });
      this.emit('open');
      if (head && head.length) this._onData(head);
    });
    req.on('response', (res) => {
      res.resume();
      this.emit('error', new Error(`ws upgrade rejected: HTTP ${res.statusCode}`));
    });
    req.on('error', (err) => { if (!this.closed) this.emit('error', err); });
    req.setTimeout(this.timeout, () => { req.destroy(new Error('ws timeout')); });
    req.end();
  }

  _onClose() {
    if (this.closed) return;
    this.closed = true;
    this.emit('close');
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.socket && !this.socket.destroyed) {
        this._sendFrame(0x8, Buffer.alloc(0));
        this.socket.end();
        setTimeout(() => { try { if (this.socket) this.socket.destroy(); } catch (_) {} }, 300).unref?.();
      }
    } catch (_) {}
    try { if (this.req) this.req.destroy(); } catch (_) {}
    this.emit('close');
  }

  send(obj) {
    if (this.closed || !this.socket) return false;
    try {
      this._sendFrame(0x1, Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8'));
      return true;
    } catch (_) { return false; }
  }

  _sendFrame(opcode, payload) {
    const len = payload.length;
    const mask = crypto.randomBytes(4);
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  _onData(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (true) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let pos = 2;
      if (len === 126) {
        if (this.buf.length < pos + 2) return;
        len = this.buf.readUInt16BE(pos); pos += 2;
      } else if (len === 127) {
        if (this.buf.length < pos + 8) return;
        len = Number(this.buf.readBigUInt64BE(pos)); pos += 8;
      }
      let mask = null;
      if (masked) {
        if (this.buf.length < pos + 4) return;
        mask = this.buf.subarray(pos, pos + 4); pos += 4;
      }
      if (len > 16 * 1024 * 1024) { this.close(); return; }
      if (this.buf.length < pos + len) return;
      let payload = Buffer.from(this.buf.subarray(pos, pos + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(pos + len);

      if (opcode === 0x9) { // ping
        try { this._sendFrame(0xA, payload); } catch (_) {}
        continue;
      }
      if (opcode === 0xA) continue; // pong
      if (opcode === 0x8) { this.close(); return; }
      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) this._deliver(payload);
        else this.frag = payload;
      } else if (opcode === 0x0 && this.frag) {
        this.frag = Buffer.concat([this.frag, payload]);
        if (fin) { const f = this.frag; this.frag = null; this._deliver(f); }
      }
    }
  }

  _deliver(payload) {
    const text = payload.toString('utf8');
    let msg;
    try { msg = JSON.parse(text); } catch (_) { msg = text; }
    this.emit('message', msg);
  }
}

module.exports = { LcuSocket };
