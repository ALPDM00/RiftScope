# Encode the supplied PNG as a Windows multi-resolution icon.
Add-Type -AssemblyName System.Drawing
$src=[Drawing.Bitmap]::FromFile((Resolve-Path "$PSScriptRoot\..\RiftScope-icon.png"))
$sizes=16,20,24,32,40,48,64,96,128,256
$memory=[IO.MemoryStream]::new()
$writer=[IO.BinaryWriter]::new($memory)
$writer.Write([uint16]0)
$writer.Write([uint16]1)
$writer.Write([uint16]$sizes.Count)
$offset=6+16*$sizes.Count
foreach($size in $sizes) {
  $image=[Drawing.Bitmap]::new($size,$size)
  $g=[Drawing.Graphics]::FromImage($image)
  $g.InterpolationMode='HighQualityBicubic'
  $g.DrawImage($src,0,0,$size,$size)
  $g.Dispose()
  $png=[IO.MemoryStream]::new()
  $image.Save($png,[Drawing.Imaging.ImageFormat]::Png)
  $image.Dispose()
  $writer.Write([byte]($size%256))
  $writer.Write([byte]($size%256))
  $writer.Write([uint16]0)
  $writer.Write([uint16]1)
  $writer.Write([uint16]32)
  $writer.Write([uint32]$png.Length)
  $writer.Write([uint32]$offset)
  $pos=$memory.Position
  $memory.Position=$offset
  $writer.Write($png.ToArray())
  $offset=$memory.Position
  $memory.Position=$pos
  $png.Dispose()
}
[IO.File]::WriteAllBytes("$PSScriptRoot\RiftScope.ico",$memory.ToArray())
$writer.Dispose()
$src.Dispose()
