using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class Dashboard : Form {
    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string id;
        using (var sha = SHA256.Create())
            id = @"Local\Zhijuan-" + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Host.Root.ToUpperInvariant())));
        bool first;
        using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, id, out first)) {
            if (!first) { wake.Set(); return; }
            using (var panel = new Dashboard(wake)) Application.Run(panel);
        }
    }

    static readonly Color Ink = Color.FromArgb(26, 49, 61), Soft = Color.FromArgb(83, 107, 118),
        Green = Color.FromArgb(5, 117, 97), Paper = Color.FromArgb(241, 246, 246),
        Amber = Color.FromArgb(159, 78, 14), Mint = Color.FromArgb(228, 246, 239);
    readonly Host host = new Host();
    readonly NotifyIcon tray;
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly EventWaitHandle wake;
    readonly Button launch, toggle, backup, restore, reset, copy;
    readonly Label status, address, database, model, caption, hint, value;
    readonly Panel info;
    readonly TextBox log;
    readonly ToolStripMenuItem trayOpen;
    bool running, busy, stopping, closing, completed, fault, ready;
    string url, code;
    long expires;
    int active;
    static Font Face(float size, bool bold) {
        return new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Point);
    }
    static T Place<T>(Control parent, T c, int x, int y, int w, int h) where T:Control {
        c.SetBounds(x,y,w,h);
        parent.Controls.Add(c);
        return c;
    }
    static Label TextAt(Control parent, string text, int x, int y, int w, int h, float size, Color color, bool bold=false) {
        return Place(parent,new Label { Text=text, ForeColor=color, Font=Face(size,bold),
            TextAlign=ContentAlignment.MiddleLeft, AutoEllipsis=true, UseMnemonic=false },x,y,w,h);
    }
    static Button ActionAt(Control parent,string text,int x,int y,int width,Action action,bool primary=false) {
        var b=Place(parent,new Button {Text=text,FlatStyle=FlatStyle.Flat,BackColor=primary?Green:Color.White,
            ForeColor=primary?Color.White:Ink,Cursor=Cursors.Hand,Font=Face(9.5f,true)},x,y,width,38);
        b.FlatAppearance.BorderSize=primary?0:1;
        b.FlatAppearance.BorderColor=Color.FromArgb(204,219,221);
        b.EnabledChanged+=delegate {
            b.BackColor=b.Enabled?(primary?Green:Color.White):Color.FromArgb(229,235,236);
        };
        b.Click+=delegate {action();};
        return b;
    }

    public Dashboard(EventWaitHandle handle) {
        wake=handle;
        SuspendLayout();
        Text="知卷 · 本机控制台";
        Icon=Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location);
        ClientSize=new Size(600,536);
        AutoScaleDimensions=new SizeF(96,96);
        AutoScaleMode=AutoScaleMode.Dpi;
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false;
        StartPosition=FormStartPosition.CenterScreen;
        BackColor=Paper;
        Font=Face(10,false);
        string version=Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
        var header=Place(this,new Panel { BackColor=Ink },0,0,600,76);
        Place(header,new PictureBox { Image=Icon.ToBitmap(), SizeMode=PictureBoxSizeMode.Zoom },26,19,38,38);
        TextAt(header,"知卷",76,15,78,44,18,Color.White,true);
        TextAt(header,"数学批阅  /  本机控制台",151,20,265,38,10,Color.FromArgb(195,223,224));
        var ver=TextAt(header,"v"+version,452,20,120,38,10,Color.FromArgb(158,232,210),true);
        ver.TextAlign=ContentAlignment.MiddleRight;

        var panel=Place(this,new Panel { BackColor=Color.White },22,94,556,163);
        status=TextAt(panel,"正在检查环境",19,12,290,36,15,Green,true);
        address=TextAt(panel,"仅在本机运行",20,51,316,29,10,Soft);
        launch=ActionAt(panel,"打开工作台",317,22,114,OpenBrowser,true);
        toggle=ActionAt(panel,"启动服务",441,22,96,Toggle);
        Place(panel,new Panel {BackColor=Paper},20,90,517,2);
        TextAt(panel,"本机数据库",20,104,110,19,9,Soft);
        database=TextAt(panel,"待检查",20,124,200,28,10,Ink,true);
        TextAt(panel,"云端批阅",206,104,120,19,9,Soft);
        model=TextAt(panel,"待检查",206,124,180,28,10,Ink,true);
        TextAt(panel,"访问范围",396,104,140,19,9,Soft);
        TextAt(panel,"仅此电脑",396,124,140,28,10,Ink,true);

        info=Place(this,new Panel {BackColor=Mint},22,268,556,78);
        caption=TextAt(info,"使用提示",18,8,414,26,9,Green,true);
        value=TextAt(info,"正在校验程序文件，请稍候。",18,33,520,35,10,Ink);
        copy=ActionAt(info,"复制验证码",424,20,114,CopyCode);
        backup=ActionAt(this,"备份数据",22,361,126,Backup);
        restore=ActionAt(this,"恢复备份",158,361,130,Restore);
        reset=ActionAt(this,"重设管理员密码",298,361,158,ResetOwner);
        ActionAt(this,"备份目录",466,361,112,OpenBackups);
        TextAt(this,"运行日志",23,409,112,24,9,Soft,true);
        hint=TextAt(this,"最小化可收至系统托盘",171,409,406,24,9,Soft);
        hint.TextAlign=ContentAlignment.MiddleRight;
        log=Place(this,new TextBox { ReadOnly=true,Multiline=true,Font=Face(9,false),ForeColor=Soft,
            BorderStyle=BorderStyle.None,BackColor=Color.White,ScrollBars=ScrollBars.Vertical },22,438,556,80);
        var menu=new ContextMenuStrip();
        menu.Items.Add("显示控制台",null,delegate {BringBack();});
        trayOpen=new ToolStripMenuItem("打开工作台",null,delegate {OpenBrowser();});
        menu.Items.Add(trayOpen);
        menu.Items.Add("停止并退出",null,delegate {BringBack();Close();});
        tray=new NotifyIcon { Icon=Icon,Text=Text,Visible=true,ContextMenuStrip=menu };
        tray.DoubleClick+=delegate {BringBack();};
        Resize+=delegate {if(WindowState==FormWindowState.Minimized)Hide();};
        FormClosing+=OnClosingRequest;
        FormClosed+=delegate {timer.Dispose();tray.Visible=false;tray.Dispose();menu.Dispose();};
        timer.Interval=500;
        timer.Tick+=delegate {
            if(wake.WaitOne(0))BringBack();
            if(code!=null)ShowExpiry();
        };
        timer.Start();
        Shown+=delegate {Start();};
        ResumeLayout(true);
        Buttons();
    }

    void BringBack() {Show();WindowState=FormWindowState.Normal;Activate();}
    void Log(string text) {
        if(log.Lines.Length>200)log.Clear();
        log.AppendText("  "+DateTime.Now.ToString("HH:mm:ss")+"   "+text+Environment.NewLine);
        log.SelectionStart=log.TextLength;
        log.ScrollToCaret();
    }
    void State(string text,Color color) {
        status.Text="●  "+text;
        status.ForeColor=color;
        tray.Text="知卷 · "+text;
    }
    void Note(string title,string text,bool warning=false) {
        code=null;
        copy.Visible=false;
        value.Width=info.Width-value.Left*2;
        caption.Text=title;
        caption.ForeColor=warning?Amber:Green;
        info.BackColor=warning?Color.FromArgb(255,243,226):Mint;
        value.Text=text;
    }
    void ShowExpiry() {
        long left=(expires-DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()+999)/1000;
        if(left<=0){Note("初始化验证码已过期","请停止后重新启动服务，获取新的验证码。",true);return;}
        caption.Text=String.Format("首次部署  /  初始化验证码    {0}:{1:00} 后失效",left/60,left%60);
    }
    void CopyCode() {
        if(code==null)return;
        ShowExpiry();
        if(code==null)return;
        try {Clipboard.SetText(code);Log("验证码已复制，请在本机网页中粘贴。");}
        catch {Log("剪贴板正忙，请手动输入或稍后重试。");}
    }
    void Buttons() {
        bool offline=!running&&!busy&&!stopping;
        launch.Enabled=trayOpen.Enabled=running&&!stopping;
        toggle.Text=running?"停止服务":"启动服务";
        toggle.Enabled=!busy&&!stopping;
        backup.Enabled=!busy&&!stopping&&(running?ready:File.Exists(Path.Combine(Host.Root,"data","paper.sqlite")));
        restore.Enabled=reset.Enabled=offline;
        hint.Text=running?"最小化可收至托盘，恢复或重设密码请先停服":"本次运行记录仅在此窗口保留";
    }
    void OpenBrowser() {
        if(!running||stopping||url==null)return;
        try {Process.Start(new ProcessStartInfo(url) { UseShellExecute=true });}
        catch {Log("请在浏览器中手动打开上方本机地址。");}
    }
    void OpenBackups() {
        if(!Directory.Exists(Host.Backups)){Log("暂无备份，请先完成一次备份。");return;}
        try {Process.Start(new ProcessStartInfo(Host.Backups){UseShellExecute=true});}
        catch {Log("请在程序所在目录打开 data\\backups。");}
    }
}
