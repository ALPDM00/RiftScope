Add-Type -AssemblyName System.Drawing
function New-RiftPanel([bool]$wide) {
  $w = if ($wide) {150} else {164}
  $h = if ($wide) {57} else {314}
  $bmp = [Drawing.Bitmap]::new($w*4,$h*4,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.ScaleTransform(4,4)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAliasGridFit'
  function colorOf($hex) { [Drawing.ColorTranslator]::FromHtml("#$hex") }
  function labelAt($font,$size,$str,$x,$y,$hex) {
    $f=[Drawing.Font]::new($font,$size,[Drawing.FontStyle]::Regular,[Drawing.GraphicsUnit]::Pixel)
    $brush=[Drawing.SolidBrush]::new((colorOf $hex))
    $g.DrawString($str,$f,$brush,$x,$y)
    $f.Dispose()
    $brush.Dispose()
  }
  $g.Clear((colorOf '321bdd'))
  if (!$wide) {
    labelAt Consolas 9 'RS    /    DESKTOP' 11 13 f2f2f2
    labelAt Impact 64 'RIFT' 7 28 f2f2f2
    labelAt Impact 55 'SCOPE' 7 91 f2f2f2
    labelAt 'Microsoft YaHei' 18 '观 峡' 11 161 f2f2f2
  }
  $g.TranslateTransform(0,($h-90))
  if ($wide) { $g.TranslateTransform(89,5); $g.ScaleTransform(.53,.64) }
  foreach ($spec in @(
    @(0, '181818','525259', -37),@(18,'a06d50','f3cfad',-17),
    @(31,'170da0','685aff',-5),@(46,'99989e','ffffff',16),
    @(65,'101016','41404b',31),@(80,'835332','dfbb9c',47))) {
    $y=$spec[0]; $t=$spec[3]
    $p=[Drawing.Drawing2D.GraphicsPath]::new()
    $p.AddBezier(-20,($y+12),70,($y+99),85,($t-95),189,$t)
    $p.AddLine(189,$t,189,($t+44))
    $p.AddBezier(189,($t+44),94,($t-78),100,($y+106),-20,($y+31))
    $p.CloseFigure()
    $b=[Drawing.Drawing2D.LinearGradientBrush]::new([Drawing.Point]::new(-5,0),[Drawing.Point]::new(165,0),(colorOf $spec[1]),(colorOf $spec[2]))
    $b.SetBlendTriangularShape(.65)
    $g.FillPath($b,$p)
    $weave=[Drawing.Drawing2D.HatchBrush]::new('LightDownwardDiagonal',[Drawing.Color]::FromArgb(52,0,0,0),[Drawing.Color]::Transparent)
    $g.FillPath($weave,$p)
    $weave.Dispose(); $b.Dispose(); $p.Dispose()
  }
  if ($wide) { $name='header' ; $g.ResetTransform(); $g.ScaleTransform(4,4); labelAt Impact 21 RIFTSCOPE 5 12 f2f2f2 }
  else {$name='side'; labelAt Consolas 9 'WIN  /  X64' 10 68 f2f2f2}
  $bmp.Save("$PSScriptRoot\$name.bmp",[Drawing.Imaging.ImageFormat]::Bmp)
  $g.Dispose(); $bmp.Dispose()
}
New-RiftPanel $false
New-RiftPanel $true
