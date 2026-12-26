// Exercise the shipped form with the normal WinForms message loop and an isolated database.
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Reflection;
using System.Threading;
using System.IO;
using System.Net;
using System.Linq;
using System.Diagnostics;

class Smoke {
    static Form form;
    static object Get(string name){return form.GetType().GetField(name,BindingFlags.Instance|BindingFlags.NonPublic).GetValue(form);}
    static void WaitFor(Func<bool> ok){
        var start=Stopwatch.StartNew();
        while(!ok()){
            if(start.ElapsedMilliseconds>15000)throw new Exception("Timeout: "+((Control)Get("log")).Text);
            Application.DoEvents(); Thread.Sleep(25);
        }
    }
    static void Click(string field) {
        Button b=(Button)Get(field);
        if(!b.Enabled)throw new Exception(field+" disabled");
        b.PerformClick();
    }
    static void Capture(string filename) {
        using(var bm=new Bitmap(form.Width,form.Height)){
            form.DrawToBitmap(bm,new Rectangle(0,0,bm.Width,bm.Height));
            bm.Save(filename,System.Drawing.Imaging.ImageFormat.Png);
        }
    }
    static void Dialog(string action, string password) {
        bool submitted=false;
        form.BeginInvoke(new Action(delegate {
            var f=Application.OpenForms.Cast<Form>().Single(x=>x!=form);
            try {
                var inputs=f.Controls.OfType<TextBox>().ToArray();
                Button ok=f.Controls.OfType<Button>().Last();
                if(ok.Enabled)return;
                if(action=="restore")inputs[0].Text="RESTORE";
                else {
                    inputs[0].Text="admin";inputs[1].Text=password;inputs[2].Text=password;
                }
                if(!ok.Enabled)return;
                submitted=true;
                ok.PerformClick();
            } finally {if(!submitted)f.Close();}
        }));
        Click(action);
        if(!submitted)throw new Exception("Confirmation failed: "+action);
        WaitFor(()=>!(bool)Get("busy"));
        if((bool)Get("fault"))throw new Exception(((Control)Get("log")).Text);
    }
    static void Post(string action,string password) {
        using(var web=new WebClient()){
            web.Proxy=null;
            string url=(string)Get("url");
            web.Headers["Content-Type"]="application/json";
            web.Headers["Origin"]=url;
            web.UploadString(url+"/api/"+action,"POST","{\"name\":\"admin\",\"password\":\""+password+"\",\"code\":\""+Get("code")+"\",\"mode\":\"personal\"}");
        }
    }
    [STAThread]
    static int Main() {
        if(Directory.Exists("data"))return 2;
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        var wake=new EventWaitHandle(false,EventResetMode.AutoReset);
        var exe=Assembly.LoadFrom(Path.GetFullPath("知卷.exe"));
        form=(Form)Activator.CreateInstance(exe.GetType("Dashboard"),new object[]{wake});
        int result=1;
        form.Shown+=delegate {form.BeginInvoke(new Action(delegate {result=Test(wake);Application.ExitThread();}));};
        form.ShowInTaskbar=false;form.StartPosition=FormStartPosition.Manual;form.Location=new Point(-2000,-2000);
        Application.Run(form);wake.Dispose();return result;
    }
    static int Test(EventWaitHandle wake){
        try {
            WaitFor(()=> (bool)Get("running"));
            string code=(string)Get("code"),old=Guid.NewGuid().ToString(),next=Guid.NewGuid().ToString();
            if(code==null||code.Length!=24)throw new Exception("missing setup code");
            Post("setup",old);
            WaitFor(()=> (bool)Get("ready"));
            if(Get("code")!=null||((Control)Get("log")).Text.Contains(code))throw new Exception("Code in log");
            Capture("home.png");
            Click("backup");
            WaitFor(()=> !(bool)Get("busy"));
            if(Directory.GetFiles("data/backups").Length!=1)throw new Exception("no backup");
            Click("toggle");WaitFor(()=> !(bool)Get("stopping"));
            Dialog("reset",next);
            Click("toggle");WaitFor(()=> (bool)Get("ready"));
            Post("login",next);
            form.WindowState=FormWindowState.Minimized;
            WaitFor(()=> !form.Visible);
            wake.Set();WaitFor(()=>form.Visible);
            Click("toggle");WaitFor(()=> !(bool)Get("stopping"));
            Dialog("restore","");
            Click("toggle");WaitFor(()=> (bool)Get("ready"));
            Post("login",old);
            Click("toggle");WaitFor(()=> !(bool)Get("stopping"));
            File.Move("app/public/app.js","app/public/app.js.simulate-missing");
            Click("toggle");WaitFor(()=> !(bool)Get("busy"));
            if(!((Control)Get("log")).Text.Contains("app.js"))throw new Exception("missing-file detection");
            File.Move("app/public/app.js.simulate-missing","app/public/app.js");
            Console.WriteLine("PASS setup, concealment, backup, stop, restart, tray, wake, password reset, restore, missing-file detection");
            return 0;
        } catch(Exception e){Console.WriteLine(e);return 1;}
        finally{((NotifyIcon)Get("tray")).Dispose();}
    }
}
