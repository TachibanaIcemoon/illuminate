// Windows integration fixture. An ephemeral test certificate is pinned only on
// the test partition; it is never installed in the operating system.
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";

export async function fixtureSchool({app, pdf, visits, port=0, account}) {
  const domain="library.school.test";
  const script=String.raw`
    $ErrorActionPreference='Stop'
    $key=[Security.Cryptography.RSA]::Create(2048)
    $request=[Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=library.school.test",$key,
      [Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $names=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $names.AddDnsName("library.school.test")
    $request.CertificateExtensions.Add($names.Build())
    $cert=$request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddDays(-1),[DateTimeOffset]::UtcNow.AddDays(1))
    [Console]::WriteLine([Convert]::ToBase64String($cert.RawData))
    [Console]::WriteLine([Convert]::ToBase64String($cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,"")))
    $cert.Dispose()
    $key.Dispose()
  `;
  const [publicPart,bundle]=execFileSync("pwsh.exe",["-NoProfile","-NonInteractive","-Command",script],
    {windowsHide:true,encoding:"utf8"}).trim().split(/\r?\n/);
  const fingerprint=new X509Certificate(Buffer.from(publicPart,"base64")).fingerprint256;
  const server=createServer({pfx:Buffer.from(bundle,"base64"),passphrase:""},(request,response)=>{
    const url=new URL(request.url,"https://"+domain);
    visits.push(url.pathname);
    if(account) {
      response.setHeader("Cache-Control","no-store");
      if(url.pathname==="/"){
        if(account.mode==="portal"&&request.headers.cookie?.includes("QA-access=mock-session")){
          response.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
          response.end(`<!doctype html><h1>资源入口</h1><button onclick="document.querySelector('section').hidden=false">快速跳转</button>
            <section hidden><select><option>http://</option><option>https://</option></select>
            <input type="text"><button id="go">立即跳转</button></section>
            <script>
              document.querySelector("#go").onclick=()=>{
                const address=document.querySelector("select").value+document.querySelector("input").value;
                if(!address.startsWith("https://doi.org/10.9999/"))return;
                window.open("/full?doi="+encodeURIComponent(address.substring("https://doi.org/".length)),"_blank");
              };
            </script>`);return;
        }
        response.writeHead(302,{location:account.mode==="moved"?"/unbound":"/login?service=mock"});
        response.end();return;
      }
      if(["/login","/unbound"].includes(url.pathname)){
        response.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
        if(account.mode==="widget"){
          response.end(`<!doctype html><title>Local login widget</title>
            <form><input type="text" name="username" placeholder="用户名">
            <input type="password" name="password" placeholder="密码"><input type="text" placeholder="验证码" hidden>
            <span role="button" id="login">登 录</span></form>
            <form hidden><input type="password" autocomplete="new-password"></form>
            <script>
              document.querySelector("#login").onclick=async()=>{
                const body=new URLSearchParams(new FormData(document.querySelector("form")));
                const reply=await fetch("/session",{method:"POST",body});
                if(reply.ok)location.assign("/library");
              };
            </script>`);return;
        }
        const method=account.mode==="get"?"get":"post";
        const action=account.mode==="external"?"https://another.school.test/submit":"/session";
        const extra=account.mode==="otp"?'<label>验证码<input name="otp" autocomplete="one-time-code" required></label>':"";
        const late=account.mode==="lateChallenge"?
          '<script>document.querySelector("input[type=password]").oninput=()=>setTimeout(()=>document.body.append("请完成安全验证"),80)</script>':"";
        const hint=account.mode==="reset"?' autocomplete="new-password" placeholder="请输入新密码"':"";
        response.end('<!doctype html><title>School</title><h1>Test login</h1><form method="'+method+'" action="'+action+'">'+
          '<input type="text" name="username" required><input name="password" type="password" required'+hint+'>'+extra+
          '<button type="submit">登录</button></form>'+late);return;
      }
      if(url.pathname==="/session"){
        let data="";
        request.on("data",chunk=>{data+=chunk;});
        request.on("end",()=>{
          const body=new URLSearchParams(data);
          if(request.method!=="POST"||body.get("username")!==account.user||body.get("password")!==account.password){
            visits.push("unexpected-data");
            response.writeHead(403);response.end();return;
          }
          if(account.mode==="denied"){
            response.writeHead(303,{location:"/login?error=1"});response.end();return;
          }
          response.writeHead(303,{location:"/library","Set-Cookie":"QA-access=mock-session; Secure; HttpOnly; SameSite=Lax; Path=/"});
          response.end();
        });
        return;
      }
      if(url.pathname==="/library"){
        response.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
        response.end("<!doctype html><h1>图书馆</h1><button>退出登录</button>");return;
      }
    }
    if(url.pathname==="/"){
      response.writeHead(200,{"Content-Type":"text/html","Set-Cookie":"QA-access=mock-session; HttpOnly; Secure; SameSite=Lax; Path=/"});
      response.end("<!doctype html><title>University QA</title><p>Signed in for this virtual library.</p>");return;
    }
    if(url.pathname==="/favicon.ico"){response.writeHead(204);response.end();return;}
    if(!request.headers.cookie?.includes("QA-access=mock-session")){
      visits.push("no-test-session");
      response.writeHead(401); response.end("Missing test login");return;
    }
    if(url.pathname==="/full"){
      if(url.searchParams.get("doi")==="10.9999/denied"){
        response.writeHead(401);response.end("Access denied for this item");return;
      }
      response.writeHead(302,{location:"/article?doi="+encodeURIComponent(url.searchParams.get("doi"))});response.end();return;
    }
    if(url.pathname==="/article"){
      response.writeHead(200,{"Content-Type":"text/html"});
      if(url.searchParams.get("doi")==="10.9999/final"){
        response.end('<a href="article.pdf"><span>Download PDF</span></a>');return;
      }
      response.end('<meta name="citation_doi" content="'+url.searchParams.get("doi")+'"><meta name="citation_pdf_url" content="article.pdf">');return;
    }
    if(url.pathname==="/article.pdf"){
      response.writeHead(200,{"Content-Type":"application/pdf","Content-Length":pdf.length});response.end(pdf);return;
    }
    response.writeHead(404);response.end();
  });
  server.listen(port,"127.0.0.1");await once(server,"listening");
  const origin="https://"+domain+":"+server.address().port;
  let current;
  app.on("session-created",ses=>{
    if (ses.isPersistent())return;
    current=ses;
    ses.webRequest.onBeforeRequest((details,reply)=>reply({cancel:!details.url.startsWith(origin+"/")}));
    ses.setCertificateVerifyProc((req,reply)=>{
      const same=req.hostname===domain && new X509Certificate(req.certificate.data).fingerprint256===fingerprint;
      reply(same ? 0 : -2);
    });
  });
  return {origin,partition:()=>current,close:()=>server.close()};
}
