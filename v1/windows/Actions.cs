using System;
using System.ComponentModel;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class Dashboard {
    void Toggle() {
        if(busy||stopping)return;
        if(!running)Start();
        else if(active==0||MessageBox.Show(this,"有批阅正在进行，停服将等待当前请求结束。确认继续？","停止服务",
            MessageBoxButtons.OKCancel,MessageBoxIcon.Question)==DialogResult.OK)Stop();
    }
    void Start() {
        State("正在启动",Green);
        address.Text="正在检查文件与运行环境…";
        Note("启动检查","正在校验程序文件和内置运行时。");
        Run(new {action="start"});
    }
    void Stop() {
        stopping=true;Buttons();
        State("正在停止",Soft);
        Note("正在安全停机","等待已提交的请求结束，请保留此窗口。");
        host.Disconnect();
    }
    void OnClosingRequest(object sender,FormClosingEventArgs e) {
        if(e.CloseReason==CloseReason.WindowsShutDown||e.CloseReason==CloseReason.TaskManagerClosing){
            host.Disconnect();return;
        }
        if(!running&&!busy&&!stopping)return;
        e.Cancel=true;
        if(stopping){closing=true;return;}
        if(busy){Log("请等待当前操作结束后再退出。");return;}
        if(MessageBox.Show(this,"退出会停止本机服务。只想保留后台运行时，请选择取消并最小化。",
            "停止服务并退出？",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)==DialogResult.OK){
            closing=true;Stop();
        }
    }
    async void Run(object first) {
        busy=true;completed=fault=false;
        Buttons();
        try {
            string issue=await Task.Run(() => Host.CheckFiles());
            if(issue!=null){
                Log(issue);Error("请从可信发布页下载完整 ZIP，重新解压后再启动。");
                return;
            }
            Log("程序文件校验通过。");
            await host.Run(first,Receive);
            if(!completed&&!fault)Error("本机进程提前退出，请检查解压目录、系统运行环境和安全事件记录。");
        } catch (Win32Exception e) {
            Log("Windows 错误 "+e.NativeErrorCode);
            Error("无法启动内置运行时，请检查系统安全通知和目录权限。");
        } catch (UnauthorizedAccessException) {Error(Explain("permissions"));}
          catch (Exception) {Error("无法完成操作，请确认文件完整且目录可读写。");}
        finally {
            running=busy=stopping=ready=false;
            active=0;url=null;code=null;
            address.Text="服务未运行";
            model.Text="未连接";database.Text="已关闭";
            Buttons();
            if(closing)Close();
        }
    }
    static string Explain(string reason) {
        switch(reason){
            case "locked":return "此目录已有服务或维护任务，请返回原窗口操作。";
            case "permissions":return "目录无法读写，请将完整程序移至当前用户可写的本机目录。";
            case "space":return "磁盘空间不足，请先腾出空间。";
            case "port":return "指定端口已占用，请关闭冲突的服务后再试。";
            case "database":return "数据库忙或校验失败，请保留原数据，检查备份及版本。";
            case "configuration":return "请检查配置。便携版仅支持本机访问，不使用外网部署参数。";
            case "password":return "请核对超级管理员用户名并选择更安全的新密码。";
            case "backup":return "备份未完成，请检查初始化状态、磁盘空间与目录权限。";
            case "snapshot":return "备份不可用，请选择本机备份目录中的有效快照。";
            default:return "操作未完成，请检查本机配置及备份文件。";
        }
    }
    void Error(string text) {
        fault=true;State("操作未完成",Amber);Note("需要处理",text,true);Log(text);BringBack();
    }
    void Receive(Notice n) {
        switch(n.@event){
            case "listening":
                if(n.port<1||n.port>65535)throw new InvalidDataException();
                url="http://127.0.0.1:"+n.port;
                address.Text=url;
                if(n.lowSpace)Log("可用磁盘空间低于 512 MB，请及时清理。");
                if(n.fallback)Log("默认端口已占用，已切换到 "+n.port+"。");
                Log("本机服务已启动，地址为 "+url);
                break;
            case "status":
                if(stopping||url==null)return;
                bool first=!running;
                if(first)busy=false;
                running=true;active=n.active;ready=n.ready;
                State(active>0?"批阅中 · "+active+" 个请求":"服务运行正常",Green);
                database.Text=ready?"已连接":"等待初始化";
                model.Text=n.online?"已配置":"离线或暂不可用";
                if(!ready&&n.setup!=null) {
                    Note("首次部署",n.setup);
                    code=n.setup;expires=n.expires;
                    copy.Visible=true;
                    value.Width=copy.Left-value.Left;
                    ShowExpiry();
                } else if(!ready)Note("初始化验证码已过期","请停止后重新启动服务，获取新的验证码。",true);
                else if(first||code!=null||caption.Text.Contains("初始化")) {
                    Note("本机工作台","关闭网页不会停止服务。模型连通性可在网页的「模型管理」中检查。");
                    if(!first)Log("管理员已初始化，验证码已失效。");
                }
                Buttons();
                if(first&&Environment.GetEnvironmentVariable("PM_OPEN")!="0")OpenBrowser();
                break;
            case "success":
                string result=n.action=="backup"?"数据库备份已校验并保存至 data\\backups。":
                    n.action=="restore"?"恢复完成，请启动服务并重新登录，核对模型凭据和预算。":
                    "密码已更新，该账号的所有旧会话已失效。";
                Log(result);
                if(!running){completed=true;State("服务已停止",Soft);Note("操作完成",result);}
                else {busy=false;Note("备份完成","数据库快照已保存，请另行保管 data\\secrets\\models.key。");Buttons();}
                break;
            case "warning":
                busy=false;Log(Explain(n.reason));Buttons();break;
            case "error":Error(Explain(n.reason));break;
            case "stopped":
                completed=true;State("服务已停止",Soft);
                Note("离线维护","可恢复备份、重设超级管理员密码，或重新启动服务。");
                Log("服务已停止，数据库已关闭。");break;
        }
    }
    void Backup() {
        if(!running){Run(new {action="backup"});return;}
        busy=true;Buttons();
        try {host.Send(new {action="backup"});}
        catch (IOException){Log("服务连接已关闭，请重启后再试。");host.Disconnect();}
    }
    Form Prompt(string title,int height) {
        return new Form { Text=title,Icon=Icon,Font=Font,StartPosition=FormStartPosition.CenterParent,
            ClientSize=new Size(464,height),FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,
            MinimizeBox=false,ShowInTaskbar=false,BackColor=Paper,AutoScaleDimensions=new SizeF(96,96),AutoScaleMode=AutoScaleMode.Dpi };
    }
    static Button Confirm(Form f,string text,int top) {
        var cancel=ActionAt(f,"取消",223,top,90,delegate {f.DialogResult=DialogResult.Cancel;});
        f.CancelButton=cancel;
        return ActionAt(f,text,323,top,120,delegate {f.DialogResult=DialogResult.OK;},true);
    }
    void Restore() {
        string[] files;
        try {
            files=Directory.Exists(Host.Backups)?new DirectoryInfo(Host.Backups).GetFiles("paper-*.sqlite")
                .OrderByDescending(f=>f.LastWriteTimeUtc).Select(f=>f.Name).ToArray():new string[0];
        } catch {Log("无法读取 data\\backups，请检查目录访问权限。");return;}
        if(files.Length==0){Log("未找到备份，请先将知卷快照放入 data\\backups。");return;}
        using(var f=Prompt("恢复数据库",274)) {
            TextAt(f,"选择本机备份（最近修改的排在前面）",20,13,430,30,10,Ink,true);
            var select=Place(f,new ComboBox {DropDownStyle=ComboBoxStyle.DropDownList,DropDownWidth=525},20,49,422,32);
            select.Items.AddRange(files);select.SelectedIndex=0;
            select.Font=Face(9,false);
            TextAt(f,"恢复将覆盖当前数据库，已有数据库会先备份。旧会话、邀请码、未用兑换码及找回凭证失效。网页密钥需重新确认，外部费用不会撤销。",20,85,423,75,10,Amber);
            TextAt(f,"输入 RESTORE 确认",20,166,196,30,10,Ink,true);
            var word=Place(f,new TextBox(),220,168,222,30);
            var ok=Confirm(f,"恢复备份",218);ok.Enabled=false;
            word.TextChanged+=delegate {ok.Enabled=word.Text=="RESTORE";};
            if(f.ShowDialog(this)==DialogResult.OK)Run(new {action="restore",file=select.Text,confirm=word.Text});
        }
    }
    void ResetOwner() {
        using(var f=Prompt("重设本机超级管理员密码",295)) {
            TextAt(f,"仅限此电脑的部署者。重设后原有会话会失效。",20,12,425,38,10,Ink,true);
            string[] fields={"超级管理员用户名","新密码","再次输入"};
            var inputs=new TextBox[3];
            for(int i=0;i<3;i++) {
                TextAt(f,fields[i],20,58+45*i,147,30,10,Soft);
                inputs[i]=Place(f,new TextBox {UseSystemPasswordChar=i>0,MaxLength=i==0?32:128},168,60+45*i,274,30);
            }
            var ok=Confirm(f,"确认重设",238);ok.Enabled=false;
            TextAt(f,"请填写用户名，并两次输入相同的 12 至 128 位新密码。",20,192,425,32,9,Soft);
            foreach(var input in inputs)input.TextChanged+=delegate {
                ok.Enabled=inputs[0].Text.Trim().Length>0&&inputs[1].Text.Trim().Length>=12&&inputs[1].Text==inputs[2].Text;
            };
            if(f.ShowDialog(this)==DialogResult.OK)
                Run(new {action="reset",owner=inputs[0].Text.Trim(),password=inputs[1].Text});
        }
    }
}
