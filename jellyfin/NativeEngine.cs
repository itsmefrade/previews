using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Previews;

internal record Prepared(string Source,int Width,int Height,int Count,int Interval,int Bandwidth,int Shift,string Folder,Frames Frames);
// Matched pictures in order, and the filter that lays them out as 10x10 sheets.
internal record Frames(string[] Input,string Filter,int Count,string Layout);
internal record Grid(string Source,int W,int H,int Cols,int Rows,int Count,int Step,string Pattern);
internal sealed class NativeEngine(string encoder,string work,CancellationToken ct,string dataPath)
{
    static readonly HttpClient Client=new(new HttpClientHandler { AllowAutoRedirect=false,UseCookies=false })
        { Timeout=TimeSpan.FromSeconds(18),MaxResponseContentBufferSize=8_000_000 };
    static readonly Dictionary<string,string> Pins=new(){
        ["Mercury"]="a205dd9e1b4389f24b1a9b9d592b69e0d65e140f87c1f23af7ee37a0db2582bc",
        ["Venus"]="ab58aca95da4a223a6f4a7e17ba6907374b9e1b53c23a1ae0a688f7c8c61c8b4",
        ["Earth"]="5cd86b7bb52397b9d76a0b427afa6b7a5634713db3202d109a2363c3c7a525f0",
        ["Mars"]="15e5f88d7f30485c5edf77e7da7f61a61399df1e20a6d26f0d0e0956241f1c10",
        ["MarsImages"]="258a70b0f792dc46f6e32b4d81a483d9bdeee9613b70517d46d41501c7d6b9e8",
    };
    static Uri Check(string key,Uri uri){
        var hash=Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(uri.IdnHost)));
        if(uri.Scheme!="https"||!uri.IsDefaultPort||uri.UserInfo!=""||uri.Fragment!=""||hash!=Pins[key])
            throw new InvalidDataException();
        return uri;
    }
    const string Hosted="https://previews.frade.workers.dev";
    static readonly SemaphoreSlim Enrollment=new(1,1);
    static bool Usable(string key){
        var match=Regex.Match(key,@"\Ains_[A-Za-z0-9_-]{24}\.(\d{10})\.[A-Za-z0-9_-]{43}\z");
        return match.Success && long.Parse(match.Groups[1].Value,CultureInfo.InvariantCulture)>DateTimeOffset.UtcNow.ToUnixTimeSeconds()+60;
    }
    async Task<string> InstallationKey(){
        await Enrollment.WaitAsync(ct);
        try{
            var directory=Directory.CreateDirectory(Path.Combine(dataPath,"Previews"));
            var file=Path.Combine(directory.FullName,"discovery.key");
            if(File.Exists(file)){
                var existing=await File.ReadAllTextAsync(file,ct);
                if(Usable(existing))return existing;
            }
            using var response=await Client.PostAsync(Hosted+"/install/jellyfin",null,ct);
            response.EnsureSuccessStatusCode();
            using var json=JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
            var key=json.RootElement.GetProperty("key").GetString()!;
            if(!Usable(key))throw new InvalidDataException();
            var temp=file+"."+Guid.NewGuid().ToString("N");
            try{
                var options=new FileStreamOptions{Mode=FileMode.CreateNew,Access=FileAccess.Write};
                if(!OperatingSystem.IsWindows())options.UnixCreateMode=UnixFileMode.UserRead|UnixFileMode.UserWrite;
                await using(var stream=new FileStream(temp,options))
                    await stream.WriteAsync(Encoding.UTF8.GetBytes(key),ct);
                File.Move(temp,file,true);
            }finally{File.Delete(temp);}
            return key;
        }finally{Enrollment.Release();}
    }
    async Task<byte[]> Get(Uri uri,int limit=2_000_000,string? installation=null){
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(18));
        using var request=new HttpRequestMessage(HttpMethod.Get,uri);
        if(installation!=null){
            if(!uri.AbsoluteUri.StartsWith(Hosted+"/discovery/",StringComparison.Ordinal))throw new InvalidDataException();
            request.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",installation);
        }
        using var r=await Client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,timeout.Token);
        r.EnsureSuccessStatusCode();
        if(r.Content.Headers.ContentLength>limit)throw new InvalidDataException();
        using var stream=await r.Content.ReadAsStreamAsync(timeout.Token);
        using var bytes=new MemoryStream();
        byte[] buf=new byte[32768];
        int n;
        while((n=await stream.ReadAsync(buf,timeout.Token))>0){
            if(bytes.Length+n>limit)throw new InvalidDataException();
            bytes.Write(buf,0,n);
        }
        return bytes.ToArray();
    }
    static int Time(string s)=>checked((int)TimeSpan.Parse(s,CultureInfo.InvariantCulture).TotalMilliseconds);
    static readonly Regex Cues=new(@"(?m)^([0-9:.]+)\s+-->\s+([0-9:.]+)[^\n]*\n([^\s#]+)#xywh=(?:pixel:)?(\d{1,5}),(\d{1,5}),(\d{1,4}),(\d{1,4})\s*$",
        RegexOptions.NonBacktracking,TimeSpan.FromSeconds(2));

    async Task<Grid> Download(JsonElement entry,string source,string id,int? season,int? episode,double end){
        Uri index;
        var images=source=="Venus"?"Earth":source;
        if(source=="Mars"){
            var meta=Check(source,new Uri(entry.GetProperty("metadataUrl").GetString()!));
            using var data=JsonDocument.Parse(await Get(meta,600000));
            var movie=data.RootElement.GetProperty("data");
            if(movie.TryGetProperty("tmdb_id",out var movieId)&&movieId.ToString()!=id)throw new InvalidDataException();
            if(season.HasValue&&(movie.GetProperty("season").ToString()!=season.ToString()||
                movie.GetProperty("episode").ToString()!=episode.ToString()))throw new InvalidDataException();
            images="MarsImages";
            index=Check(images,new Uri(data.RootElement.GetProperty("thumbnails_url").GetString()!));
        }else index=Check(source,new Uri(entry.GetProperty("vttUrl").GetString()!));
        var text=Encoding.UTF8.GetString(await Get(index)).TrimStart('\uFEFF');
        if(!text.StartsWith("WEBVTT",StringComparison.Ordinal))throw new InvalidDataException();
        var cues=Cues.Matches(text);
        if(cues.Count<4||cues.Count>5000||text.Split("-->").Length!=cues.Count+1)throw new InvalidDataException();
        int step=Time(cues[1].Groups[1].Value);
        if(step<1000||step>60000||Math.Abs(end-step*cues.Count/1000.0)>Math.Max(75,end*.04))throw new InvalidDataException();
        var files=new List<Uri>();
        int w=0,h=0,cols=0,rows=0,each=0;
        for(int i=0;i<cues.Count;i++){
            var g=cues[i].Groups;
            var url=Check(images,new Uri(index,g[3].Value));
            if(url.Query!=""||!Regex.IsMatch(url.AbsolutePath,@"(?i)\.(jpe?g|webp)$"))throw new InvalidDataException();
            int x=int.Parse(g[4].Value),y=int.Parse(g[5].Value);
            if(i==0){w=int.Parse(g[6].Value);h=int.Parse(g[7].Value);}
            if(w<80||h<30||w>640||h>480||w!=int.Parse(g[6].Value)||h!=int.Parse(g[7].Value)||
               Math.Abs(Time(g[1].Value)-i*step)>500||Time(g[2].Value)<=Time(g[1].Value)||
               (i<cues.Count-1&&Math.Abs(Time(g[2].Value)-(i+1)*step)>500))throw new InvalidDataException();
            if(i==0||url!=files[^1]){
                if(files.Count==1){each=i;if(each!=cols*rows)throw new InvalidDataException();}
                if(files.Count>=64||files.Contains(url)||(i!=0&&i!=each*files.Count))throw new InvalidDataException();
                files.Add(url);
            }
            if(files.Count==1){
                if(y==0)cols++;
                rows=Math.Max(rows,y/h+1);
            }
            int cell=each==0?i:i%each;
            if(cols<1||x!=cell%cols*w||y!=cell/cols*h||i>=each*files.Count&&each>0)throw new InvalidDataException();
        }
        if((long)cols*rows*w*h*files.Count>96000000)throw new InvalidDataException();
        string ext=files[0].AbsolutePath.EndsWith(".webp",StringComparison.OrdinalIgnoreCase)?"webp":"jpg";
        long size=0;
        await Parallel.ForEachAsync(Enumerable.Range(0,files.Count),
            new ParallelOptions{MaxDegreeOfParallelism=4,CancellationToken=ct},async (i,token)=>{
            var data=await Get(files[i],8000000);
            if(Interlocked.Add(ref size,data.Length)>48000000||data.Length<16||
                (ext=="jpg"?data[0]!=255||data[1]!=216:Encoding.ASCII.GetString(data,8,4)!="WEBP"))throw new InvalidDataException();
            await File.WriteAllBytesAsync(Path.Combine(work,source+i+"."+ext),data,token);
        });
        return new(source,w,h,cols,rows,cues.Count,step,source+"%d."+ext);
    }

    public async Task<Prepared?> Prepare(string file,double end,string? id,string? imdb,int? season,int? episode){
        using var relay=await Loopback.Open(file,ct);
        if(file.EndsWith(".strm",StringComparison.OrdinalIgnoreCase)&&relay==null)return null;
        if(relay!=null)file=relay.Url;
        var kind=season.HasValue?"series":"movie";
        if(string.IsNullOrEmpty(id)&&imdb!=null&&Regex.IsMatch(imdb,@"^tt[0-9]{7,12}$")){
            using var map=JsonDocument.Parse(await Get(new Uri($"https://v3-cinemeta.strem.io/meta/{kind}/{imdb}.json"),6000000));
            var m=map.RootElement.GetProperty("meta");
            if(m.GetProperty("id").ToString()!=imdb||m.GetProperty("type").ToString()!=kind)return null;
            id=m.GetProperty("moviedb_id").ToString();
        }
        if(id==null||!Regex.IsMatch(id,"^[1-9][0-9]{0,9}$"))return null;
        var origin=new Uri(Environment.GetEnvironmentVariable("PREVIEWS_URL")??Hosted);
        if(origin.UserInfo!=""||origin.Scheme!="https"&&!(origin.Scheme=="http"&&origin.Host=="127.0.0.1"))throw new InvalidDataException();
        string path=season.HasValue?$"/tv/{id}/{season}/{episode}":$"/movie/{id}";
        var hosted=origin.GetLeftPart(UriPartial.Authority)==Hosted;
        var key=hosted?await InstallationKey():null;
        using var doc=JsonDocument.Parse(await Get(new Uri(origin,hosted?"/discovery"+path:path),32000,key));
        var root=doc.RootElement;
        if(!root.TryGetProperty("sources",out var sources)){
            var name=root.GetProperty("source").GetString()!;
            string sprite=root.GetProperty("sprite").GetString()!;
            if(!Regex.IsMatch(sprite,"^"+Regex.Escape(path)+@"/sprite\.jpg\?v=[a-f0-9-]{36}$")||
                !Regex.IsMatch(name,"^[A-Za-z]{3,12}$"))return null;
            int N(string key)=>root.GetProperty(key).GetInt32();
            var grid=new Grid(name,N("width"),N("height"),N("columns"),N("rows"),N("count"),N("intervalMs"),"page%d.jpg");
            if(grid.Count<4||grid.Count>5000||grid.W<80||grid.W>320||grid.H<30||grid.H>180||
                grid.Cols<1||grid.Cols>100||grid.Rows!=(grid.Count+grid.Cols-1)/grid.Cols||
                grid.Step<1000||grid.Step>60000||(long)grid.Cols*grid.Rows*grid.W*grid.H>96000000||
                Math.Abs(end-grid.Step*grid.Count/1000.0)>Math.Max(75,end*.04))return null;
            await File.WriteAllBytesAsync(Path.Combine(work,"page0.jpg"),await Get(new Uri(origin,sprite),64000000),ct);
            return await Match(grid,file,end,relay!=null);
        }
        if(root.GetProperty("tmdb").ToString()!=id||root.GetProperty("type").ToString()!=(season.HasValue?"tv":"movie")||
            (season.HasValue&&(root.GetProperty("season").ToString()!=season.ToString()||root.GetProperty("episode").ToString()!=episode.ToString())))return null;
        foreach(var entry in sources.EnumerateArray().Take(5)){
            var label=entry.GetProperty("source").GetString();
            if(label is not ("Mercury" or "Venus" or "Earth" or "Mars"))continue;
            Grid g;
            try{g=await Download(entry,label,id,season,episode,end);}
            catch(Exception e) when(!ct.IsCancellationRequested && e is HttpRequestException or InvalidDataException or FormatException or KeyNotFoundException or JsonException or TaskCanceledException){continue;}
            var result=await Match(g,file,end,relay!=null);
            if(result!=null)return result;
        }
        return null;
    }
    Process Start(bool input,params string[] args){
        var info=new ProcessStartInfo(encoder){UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=input,
            RedirectStandardError=true,RedirectStandardOutput=true,WorkingDirectory=work};
        foreach(var a in new[]{"-v","error","-nostdin","-xerror","-threads","2","-filter_threads","1"}.Concat(args))info.ArgumentList.Add(a);
        return Process.Start(info)??throw new InvalidOperationException();
    }
    async Task<byte[]> Run(params string[] args){
        using var p=Start(false,args);
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(35));
        using var reg=timeout.Token.Register(()=>{try{p.Kill(true);}catch{}});
        try{
            var err=p.StandardError.BaseStream.CopyToAsync(Stream.Null,timeout.Token);
            using var output=new MemoryStream();
            var buf=new byte[65536];
            int n;
            while((n=await p.StandardOutput.BaseStream.ReadAsync(buf,timeout.Token))>0){
                if(output.Length+n>30000000)throw new InvalidDataException();
                output.Write(buf,0,n);
            }
            await Task.WhenAll(err,p.WaitForExitAsync(timeout.Token));
            if(p.ExitCode!=0)throw new InvalidDataException("FFmpeg could not process a frame.");
            return output.ToArray();
        }finally{if(!p.HasExited)try{p.Kill(true);}catch{}}
    }
    const int Area=96*54;
    static double[]? Signature(byte[] pixels,int start){
        int top=0,bottom=54;
        bool Black(int y){
            int light=0;
            for(int x=0;x<96;x++)if(pixels[start+y*96+x]>35)light++;
            return light<4;
        }
        while(top<bottom&&Black(top))top++;
        while(bottom>top&&Black(bottom-1))bottom--;
        if(bottom-top<22)return null;
        var values=new double[144];
        for(int j=0;j<9;j++){
            int first=top+j*(bottom-top)/9,last=top+(j+1)*(bottom-top)/9;
            for(int x=0;x<96;x++)
                for(int y=first;y<last;y++)values[j*16+x/6]+=pixels[start+y*96+x]/(6.0*(last-first));
        }
        double avg=values.Average(),norm=Math.Sqrt(values.Sum(v=>(v-avg)*(v-avg)));
        if(norm<130)return null;
        return values.Select(x=>(x-avg)/norm).ToArray();
    }
    static double Score(double[]? a,double[]? b){
        if(a==null||b==null)return -1;
        double sum=0;
        for(int i=0;i<a.Length;i++)sum+=a[i]*b[i];
        return sum;
    }
    static int Edge(byte[] pixels,int w,int h){
        var edges=new List<int>();
        int limit=Math.Max(1,(int)(h*.055));
        for(int offset=0;offset+w*h<=pixels.Length;offset+=w*h){
            int Depth(int start,int direction){
                for(int d=0;d<=limit;d++){
                    int n=0;
                    for(int x=0;x<w;x++)if(pixels[offset+(start+d*direction)*w+x]>52)n++;
                    if(n>w*.08)return d;
                }
                return limit+1;
            }
            int depth=Math.Min(Depth(0,1),Depth(h-1,-1));
            if(depth<=limit)edges.Add(depth);
        }
        edges.Sort();
        return edges.Count<3?0:edges[edges.Count/4];
    }
    static int Gcd(int a,int b)=>b==0?a:Gcd(b,a%b);

    async Task<Prepared?> Match(Grid g,string file,double end,bool stream){
        string cut=$"format=yuv444p,pad={g.Cols*g.W}:{g.Rows*g.H}:0:0:black,untile={g.Cols}x{g.Rows},trim=end_frame={g.Count},setpts=PTS-STARTPTS";
        string[] sheets=["-protocol_whitelist","file","-f","image2","-framerate","1","-start_number","0","-i",g.Pattern];
        string[] gray=["-fps_mode","passthrough","-pix_fmt","gray","-f","rawvideo","pipe:1"];
        var raw=await Run([..sheets,"-vf",cut+",scale=96:54",..gray]);
        if(raw.Length!=Area*g.Count)return null;
        var pics=Enumerable.Range(0,g.Count).Select(i=>Signature(raw,i*Area)).ToArray();
        var hits=new List<(double part,int shift)>();
        var visited=new HashSet<int>();
        int? offset=null;
        foreach(double f in new[]{.18,.78,.32,.62,.48,.88,.10,.70,.39,.56}){
            int n=(int)(g.Count*f);
            if(!visited.Add(n)||pics[n]==null||pics.Where((_,i)=>Math.Abs(n-i)>1).Any(b=>Score(pics[n],b)>.91))continue;
            double pos=n*g.Step/1000.0,best=0;
            int move=0;
            void Consider(byte[] frames,int i,int delta){
                if((i+1)*Area>frames.Length)return;
                double score=Score(pics[n],Signature(frames,i*Area));
                if(score>best){best=score;move=delta;}
            }
            if(stream){
                int back=Math.Min(6,(int)pos);
                var frames=await Run(["-ss",(pos-back).ToString(CultureInfo.InvariantCulture),"-protocol_whitelist","http,tcp","-f","matroska","-i",file,
                    "-map","0:v:0","-an","-sn","-frames:v","13","-vf","fps=1,scale=96:54",..gray]);
                for(int j=0;j<13;j++)Consider(frames,j,j-back);
            }else{
                var guesses=hits.GroupBy(x=>x.shift).OrderByDescending(x=>x.Count()).Select(x=>x.Key).Take(1);
                foreach(int delta in guesses.Concat(new[]{0,5,10,-5,15,-10,20,-15,25,-20,30,-25,-30}).Distinct()){
                    if(pos+delta<0||pos+delta>=end)continue;
                    var frame=await Run(["-ss",(pos+delta).ToString(CultureInfo.InvariantCulture),"-protocol_whitelist","file","-i",file,
                        "-map","0:v:0","-an","-sn","-frames:v","1","-vf","scale=96:54",..gray]);
                    Consider(frame,0,delta);
                    if(best>.975)break;
                }
            }
            if(best<=.87)continue;
            hits.Add((f,move));
            var group=hits.Select(h=>hits.Where(x=>Math.Abs(x.shift-h.shift)<=2).OrderBy(x=>x.shift).ToList()).OrderByDescending(x=>x.Count).First();
            if(group.Count>=4&&group.Count>=hits.Count*.7&&group.Any(x=>x.part<.45)&&group.Any(x=>x.part>.55)){
                offset=group[group.Count/2].shift;
                break;
            }
        }
        if(!offset.HasValue)return null;
        int shift=offset.Value,interval=Gcd(g.Step,Math.Abs(shift*1000));
        if(interval<1000)return null;
        int repeat=g.Step/interval,deltaFrames=shift*1000/interval;
        int total=Math.Min(g.Count*repeat+deltaFrames,(int)Math.Ceiling(end*1000/interval));
        if(total<1||total>20000)return null;
        var sample=await Run([..sheets,"-vf",cut,"-frames:v",Math.Min(32,g.Count).ToString(),..gray]);
        int edge=Edge(sample,g.W,g.H),side=(int)Math.Round(g.W*edge/(double)g.H);
        string trim=edge==0?"":$",crop={g.W-2*side}:{g.H-2*edge}:{side}:{edge}:exact=1,scale={g.W}:{g.H}:flags=lanczos,setsar=1";
        string adjust=deltaFrames>0?$"tpad=start={deltaFrames}:start_mode=clone":$"trim=start_frame={-deltaFrames},setpts=PTS-STARTPTS";
        string layout=$"settb=1/1,setpts=N,tpad=stop_mode=clone:stop=1,fps={repeat},{adjust},trim=end_frame={total},tile=10x10";
        Directory.CreateDirectory(Path.Combine(work,"out"));
        await Run([..sheets,"-vf",cut+trim+","+layout+",format=yuvj444p",..Sheets("out","2")]);
        // Pictures past the end of the video are never shown.
        int used=Math.Min(g.Count,(total-deltaFrames+repeat-1)/repeat);
        return new(g.Source,g.W,g.H,total,interval,Bandwidth("out",total,interval),shift,"out",new(sheets,cut+trim,used,layout));
    }
    static string[] Sheets(string folder,string quality)=>
        ["-fps_mode","passthrough","-c:v","mjpeg","-q:v",quality,"-start_number","0",folder+"/%d.jpg"];
    int Bandwidth(string folder,int total,int interval){
        long max=Enumerable.Range(0,(total+99)/100).Max(i=>new FileInfo(Path.Combine(work,folder,i+".jpg")).Length);
        return (int)Math.Ceiling(max*80.0/interval);
    }

    // Reads one picture at a time from FFmpeg, doubles it and hands it to a second FFmpeg for tiling.
    // The unscaled sheets stay in place. Throws if the pictures cannot be finished within the budget.
    public async Task<Prepared> Upscale(Prepared r,TimeSpan budget,CancellationToken token){
        const string folder="large";
        const int warmup=2,trial=8;
        int w=r.Width,h=r.Height;
        var scaler=new Upscaler(w,h);
        byte[] small=new byte[w*h*3],large=new byte[small.Length*4];
        Directory.CreateDirectory(Path.Combine(work,folder));
        using var limit=CancellationTokenSource.CreateLinkedTokenSource(token);
        limit.CancelAfter(budget);
        using var source=Start(false,[..r.Frames.Input,"-vf",r.Frames.Filter+",format=rgb24","-frames:v",r.Frames.Count.ToString(),
            "-fps_mode","passthrough","-f","rawvideo","pipe:1"]);
        using var target=Start(true,["-f","rawvideo","-pix_fmt","rgb24","-s",$"{w*2}x{h*2}","-framerate","1","-i","pipe:0",
            "-vf",r.Frames.Layout+",format=yuvj420p",..Sheets(folder,"3")]);
        void Kill(){foreach(var p in new[]{source,target})try{p.Kill(true);}catch{}}
        using var stop=limit.Token.Register(Kill);
        try{
            var drains=new[]{source.StandardError,target.StandardError,target.StandardOutput}
                .Select(s=>s.BaseStream.CopyToAsync(Stream.Null,limit.Token)).ToArray();
            var clock=new Stopwatch();
            for(int i=0;i<r.Frames.Count;i++){
                if(i==warmup)clock.Start();
                await source.StandardOutput.BaseStream.ReadExactlyAsync(small,limit.Token);
                scaler.Run(small,large,limit.Token);
                await target.StandardInput.BaseStream.WriteAsync(large,limit.Token);
                if(i==warmup+trial-1&&clock.Elapsed/trial*r.Frames.Count>budget)throw new TimeoutException();
            }
            target.StandardInput.Close();
            await Task.WhenAll([..drains,source.WaitForExitAsync(limit.Token),target.WaitForExitAsync(limit.Token)]);
            int sheets=(r.Count+99)/100;
            if(source.ExitCode!=0||target.ExitCode!=0||Directory.GetFiles(Path.Combine(work,folder)).Length!=sheets)
                throw new InvalidDataException("FFmpeg could not tile the upscaled pictures.");
            return r with{Width=w*2,Height=h*2,Folder=folder,Bandwidth=Bandwidth(folder,r.Count,r.Interval)};
        }finally{Kill();}
    }
}
