// 服务端按未筛选的场次偏移，主页按筛选、去重后的场次翻页。
(function (RS) {
  const size = 20;
  class MatchHistory {
    constructor(puuid) {
      this.puuid = puuid;
      this.games = [];
      this.ids = new Set();
      this.offset = 0;
      this.page = 0;
      this.done = false;
      this.busy = false;
    }
    append(games) {
      for (const g of games) {
        if (!g?.gameId || this.ids.has(String(g.gameId))) continue;
        const me = g.participants?.find(p=>p.puuid===this.puuid);
        if (!me) continue;
        this.ids.add(String(g.gameId));
        this.games.push({...g, me});
      }
      this.games.sort((a,b)=>(b.gameCreation||0)-(a.gameCreation||0));
    }
    accept(response) {
      const rows = response.games || [];
      const before = this.games.length;
      this.append(rows);
      this.offset += size;
      this.done = !!response.fallback || (response.rawCount ?? rows.length)<size ||
        this.offset>=response.total || this.games.length===before;
    }
    visible(filtered) {
      const start = this.page * size;
      return filtered.slice(start,start+size);
    }
    canAdvance(count) {
      return !this.done || count > (this.page+1)*size;
    }
    async advance(matches, fetchPage, active) {
      const count = () => this.games.filter(matches).length;
      const boundary = (this.page+1)*size;
      // 当前页不足 20 条时先补齐，避免翻过去后漏看新增场次。
      const fill = count()<boundary;
      const goal = fill ? boundary : boundary+size;
      for (let i=0; i<3 && !this.done && count()<goal; i++) {
        const response = await fetchPage(this.puuid,this.offset,size);
        if (!active()) return;
        this.accept(response);
      }
      if (!fill && count()>boundary) this.page++;
    }
  }
  RS.MatchHistory = MatchHistory;
})(window.RS);
