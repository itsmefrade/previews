using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Previews;

// Relay only pre-enrolled Matroska files. FFmpeg never sees a remote redirect.
internal sealed class Loopback : IDisposable {
    readonly TcpListener server=new(IPAddress.Loopback,0);
    readonly CancellationTokenSource stop;
    readonly string key=Guid.NewGuid().ToString("N");
    readonly HttpClient client=new(new HttpClientHandler{AllowAutoRedirect=false,UseProxy=false,UseCookies=false});
    public string Url=>$"http://127.0.0.1:{((IPEndPoint)server.LocalEndpoint).Port}/{key}";
    Loopback(Uri url,CancellationToken ct){
        stop=CancellationTokenSource.CreateLinkedTokenSource(ct);
        server.Start();
        _=Accept(url,stop.Token);
    }
    public static async Task<Loopback?> Open(string file,CancellationToken ct){
        if(!file.EndsWith(".strm",StringComparison.OrdinalIgnoreCase))return null;
        string policy=Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location)!,"local-streams.json");
        if(!File.Exists(policy)||new FileInfo(file).Length>2048)return null;
        using var doc=JsonDocument.Parse(await File.ReadAllBytesAsync(policy,ct));
        var root=doc.RootElement;
        if(!root.GetProperty("files").TryGetProperty(file,out var hash))return null;
        var bytes=await File.ReadAllBytesAsync(file,ct);
        if(!Convert.ToHexString(SHA256.HashData(bytes)).Equals(hash.GetString(),StringComparison.OrdinalIgnoreCase))return null;
        var url=new Uri(Encoding.UTF8.GetString(bytes).Trim());
        if(url.Scheme!="http"||url.Host!="127.0.0.1"||url.UserInfo!=""||url.GetLeftPart(UriPartial.Authority)!=root.GetProperty("origin").GetString()||
            !url.AbsolutePath.StartsWith("/play/",StringComparison.Ordinal))return null;
        return new Loopback(url,ct);
    }
    async Task Accept(Uri url,CancellationToken ct){
        try{
            while(!ct.IsCancellationRequested){
                using var socket=await server.AcceptTcpClientAsync(ct);
                try{
                    using var limit=CancellationTokenSource.CreateLinkedTokenSource(ct);
                    limit.CancelAfter(TimeSpan.FromSeconds(30));
                    var token=limit.Token;
                    using var io=socket.GetStream();
                    byte[] header=new byte[8192];int size=0;
                    while(size<header.Length){
                        int n=await io.ReadAsync(header.AsMemory(size),token);
                        if(n==0)break;
                        size+=n;
                        if(size>=4&&Encoding.ASCII.GetString(header,size-4,4)=="\r\n\r\n")break;
                    }
                    string text=Encoding.ASCII.GetString(header,0,size);
                    if(!text.StartsWith($"GET /{key} HTTP/1.")||!text.EndsWith("\r\n\r\n"))continue;
                    var range=Regex.Match(text,@"(?im)^Range: (bytes=\d+-\d*)\r$");
                    if(!range.Success)continue;
                    using var req=new HttpRequestMessage(HttpMethod.Get,url);
                    req.Headers.Add("Range",range.Groups[1].Value);
                    using var res=await client.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,token);
                    var h=res.Content.Headers;
                    if(res.StatusCode!=HttpStatusCode.PartialContent||h.ContentRange==null||h.ContentLength==null)continue;
                    await io.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 206 Partial Content\r\nContent-Length: {h.ContentLength}\r\nContent-Range: {h.ContentRange}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n"),token);
                    await res.Content.CopyToAsync(io,token);
                }catch(Exception e) when(e is IOException or OperationCanceledException or HttpRequestException or SocketException){}
            }
        }catch(Exception)when(ct.IsCancellationRequested){}
    }
    public void Dispose(){stop.Cancel();server.Stop();client.Dispose();stop.Dispose();}
}
