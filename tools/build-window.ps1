param([switch]$Preview)
$ErrorActionPreference='Stop'
Push-Location "$PSScriptRoot\.."
try {
 $version=(Get-Content package.json -Raw -Encoding UTF8 | ConvertFrom-Json).version
 $fx="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
 $opts=@('/target:winexe',"/resource:.build\engine.exe,engine","/out:dist\RiftScope-$version-x64-setup.exe")
 if($Preview){$opts=@('/target:exe','/define:PREVIEW','/out:.build\preview.exe')}
 "[assembly:System.Reflection.AssemblyVersion(`"$version.0`")]" | Set-Content .build\version.cs -Encoding utf8
 & "$fx\csc.exe" /nologo /optimize+ /codepage:65001 /platform:x64 /win32icon:tools\RiftScope.ico "/r:$fx\WPF\PresentationCore.dll" "/r:$fx\WPF\PresentationFramework.dll" "/r:$fx\WPF\WindowsBase.dll" /r:System.Xaml.dll /r:System.Windows.Forms.dll /resource:tools\Installer.xaml,layout /resource:RiftScope-icon.png,logo @opts tools\Installer.cs .build\version.cs
 if($LASTEXITCODE){throw 'Installer build failed'}
 if($Preview){ & .\.build\preview.exe .build\setup-preview.png; if($LASTEXITCODE){throw 'Preview failed'} }
} finally {Pop-Location}

