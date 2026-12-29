using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using Forms = System.Windows.Forms;

class Installer {
    static readonly Assembly App = Assembly.GetExecutingAssembly();
    static Window window;
    static bool busy, finished;
    static string root;
    static T UI<T>(string name) where T:class { return (T)window.FindName(name); }
    static string Exe(string folder) { return Path.Combine(folder, @"client\RiftScope.exe"); }
    static void Error(string msg) {
        UI<TextBlock>("Note").Foreground = Brushes.LightSalmon;
        UI<TextBlock>("Note").Text = msg;
    }
    static void Browse() {
        using (var picker = new Forms.FolderBrowserDialog()) {
            picker.Description = "选择安装位置，将自动创建 RiftScope 子目录";
            if (picker.ShowDialog()!=Forms.DialogResult.OK) return;
            var dir = picker.SelectedPath;
            UI<TextBox>("Folder").Text = String.Equals(Path.GetFileName(dir),"RiftScope",StringComparison.OrdinalIgnoreCase)
                ? dir : Path.Combine(dir,"RiftScope");
        }
    }
    static void Validate(string dir) {
        if (dir.Length>130 || dir.Length<=3 || dir[1]!=':' || dir[2]!='\\' || dir.Contains("\"") ||
            !String.Equals(Path.GetFullPath(dir),dir,StringComparison.OrdinalIgnoreCase))
            throw new Exception("请输入本地磁盘上的完整目录，最长 130 个字符。");
        if (!UI<TextBox>("Folder").IsReadOnly && Directory.Exists(dir) && Directory.GetFileSystemEntries(dir).Length>0)
            throw new Exception("请选择空文件夹或新建一个观峡专用目录。");
        if (File.Exists(Exe(dir))) {
            try { using (File.Open(Exe(dir),FileMode.Open,FileAccess.Write,FileShare.None)) {} }
            catch(IOException) { throw new Exception("请先从系统托盘退出观峡，再点击更新。"); }
        }
        var drive = new DriveInfo(dir.Substring(0,1));
        if (drive.AvailableFreeSpace<750L*1024*1024) throw new Exception("磁盘空间不足，请预留 750 MB。");
    }
    static void Deploy(string dir,bool desktop,bool menu) {
        string temp = Path.Combine(Path.GetTempPath(),"RiftScope-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temp);
        var engine = Path.Combine(temp,"install.exe");
        try {
            using(var src=App.GetManifestResourceStream("engine"))
            using(var dst=new FileStream(engine,FileMode.CreateNew,FileAccess.Write)) src.CopyTo(dst);
            string args = "/S /DESKTOP="+(desktop?"1":"0")+" /START="+(menu?"1":"0")+" /D="+dir;
            using(var p=Process.Start(new ProcessStartInfo(engine,args){UseShellExecute=false,WorkingDirectory=temp})) {
                p.WaitForExit();
                if (p.ExitCode!=0 || !File.Exists(Exe(dir)) || !File.Exists(Path.Combine(dir,"Uninstall.exe")))
                    throw new Exception("安装未完成。请退出正在运行的观峡，检查目录权限后重试。");
            }
        } finally {
            try { File.Delete(engine); Directory.Delete(temp); } catch(IOException) {}
        }
    }
    static async void Install() {
        if (busy) return;
        var go=UI<Button>("Go");
        var progress=UI<ProgressBar>("Progress");
        try {
            if (finished) {
                Process.Start(new ProcessStartInfo(Exe(root)){WorkingDirectory=Path.Combine(root,"client"),UseShellExecute=false});
                window.Close(); return;
            }
            System.Threading.Mutex existing;
            if (System.Threading.Mutex.TryOpenExisting(@"Local\RiftScopeSetup",out existing)) {
                existing.Dispose();
                throw new Exception("另一个观峡安装程序正在运行，请关闭旧安装窗口后重试。");
            }
            root=UI<TextBox>("Folder").Text.Trim().TrimEnd('\\');
            Validate(root);
            var desktop=UI<CheckBox>("Desktop").IsChecked==true;
            var menu=UI<CheckBox>("Menu").IsChecked==true;
            busy=true;
            go.IsEnabled=UI<Button>("Exit").IsEnabled=false;
            UI<FrameworkElement>("Options").Visibility=Visibility.Collapsed;
            UI<FrameworkElement>("State").Visibility=Visibility.Visible;
            UI<TextBlock>("Heading").Text="正在安装观峡";
            UI<TextBlock>("Detail").Text="正在部署客户端与离线游戏资源…";
            UI<TextBlock>("Note").Text="";
            progress.IsIndeterminate=true;
            var old=go.Content;
            go.Content="安装中…";
            try { await Task.Run(()=>Deploy(root,desktop,menu)); }
            catch { go.Content=old; throw; }
            finished=true;
            progress.Value=100;
            UI<TextBlock>("Heading").Text="安装完成";
            UI<TextBlock>("Detail").Text="登录英雄联盟客户端，即可查看战绩。";
            go.Content="启动观峡     →";
        } catch(Exception ex) {
            Error(ex.Message);
            if(!finished) {
                UI<FrameworkElement>("Options").Visibility=Visibility.Visible;
                UI<FrameworkElement>("State").Visibility=Visibility.Collapsed;
            }
        } finally {
            busy=false;
            go.IsEnabled=UI<Button>("Exit").IsEnabled=true;
            progress.IsIndeterminate=false;
        }
    }
    [STAThread] static int Main(string[] args) {
        using(var src=App.GetManifestResourceStream("layout")) window=(Window)XamlReader.Load(src);
        var logo = new BitmapImage();
        using(var src=App.GetManifestResourceStream("logo")) {
            logo.BeginInit();
            logo.CacheOption=BitmapCacheOption.OnLoad;
            logo.StreamSource=src;
            logo.EndInit();
        }
        logo.Freeze();
        // The monochrome application mark supplies the opacity of the white header artwork.
        var mask = new FormatConvertedBitmap(logo, PixelFormats.Gray8, null, 0);
        int width=mask.PixelWidth, height=mask.PixelHeight;
        var coverage=new byte[width*height];
        mask.CopyPixels(coverage,width,0);
        var opacity=BitmapSource.Create(width,height,96,96,PixelFormats.Bgra32,null,
            Array.ConvertAll(coverage, a => (int)a << 24),width*4);
        UI<Border>("BrandLogo").OpacityMask=new ImageBrush(opacity){Stretch=Stretch.Uniform};
        string version=App.GetName().Version.ToString(3);
        string key=@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\RiftScope";
        var previous=Registry.GetValue(key,"InstallLocation",null) as string;
        var update=!String.IsNullOrEmpty(previous) && File.Exists(Exe(previous));
        var folder=UI<TextBox>("Folder");
        folder.Text=update?previous:Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"Programs\RiftScope");
        folder.IsReadOnly=update;
        UI<Button>("Browse").IsEnabled=!update;
        if(update) {
            UI<CheckBox>("Desktop").IsChecked=File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"RiftScope 观峡.lnk"));
            UI<CheckBox>("Menu").IsChecked=File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"RiftScope 观峡.lnk"));
        }
        UI<TextBlock>("Version").Text=update?"v"+Registry.GetValue(key,"DisplayVersion","")+"  →  v"+version:"v"+version+"   /   x64";
        UI<TextBlock>("Note").Text=update?"请先从托盘退出观峡。更新会保留设置、备注和相遇记录。":"仅为当前用户安装，个人数据保存在用户目录。";
        UI<Button>("Go").Content=update?"更新观峡     →":"立即安装     →";
        UI<Button>("Go").Click+=(s,e)=>Install();
        UI<Button>("Min").Click+=(s,e)=>window.WindowState=WindowState.Minimized;
        UI<Button>("Exit").Click+=(s,e)=>window.Close();
        UI<Button>("Browse").Click+=(s,e)=>Browse();
        UI<Grid>("Header").MouseLeftButtonDown+=(s,e)=>window.DragMove();
        window.Closing+=(s,e)=>e.Cancel=busy;
        window.PreviewKeyDown+=(s,e)=>{if(e.Key==System.Windows.Input.Key.Escape && !busy)window.Close();};
#if PREVIEW
        var view=(FrameworkElement)window.Content;
        folder.Text=@"C:\Users\Player\AppData\Local\Programs\RiftScope";
        window.Content=null;
        view.Resources=window.Resources;
        TextElement.SetFontFamily(view,window.FontFamily);TextElement.SetFontSize(view,14);TextElement.SetForeground(view,window.Foreground);
        view.Measure(new Size(720,498));view.Arrange(new Rect(0,0,720,498));view.UpdateLayout();
        var bitmap=new RenderTargetBitmap(1440,996,192,192,PixelFormats.Pbgra32);
        bitmap.Render(view);
        var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(bitmap));
        using(var output=File.Create(args[0]))png.Save(output);
        return 0;
#else
        new Application().Run(window);
        return finished?0:1;
#endif
    }
}
