using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Configuration;
using Microsoft.Extensions.DependencyInjection;
using System.Security.Cryptography;
using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using Jellyfin.Data.Enums;
using MediaBrowser.Model.Tasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Trickplay;
using Jellyfin.Database.Implementations.Entities;
using Microsoft.Extensions.Logging;

[assembly: AssemblyVersion("0.1.0.0")]
namespace BttrPlay;

public sealed class Plugin(IApplicationPaths paths, IXmlSerializer serializer)
    : BasePlugin<BasePluginConfiguration>(paths, serializer) {
    public override string Name => "Previews";
    public override Guid Id => Guid.Parse("4a07bf59-78b8-4ee0-be44-3fb2908db9b8");
    public override string Description => "Import verified preview sheets for local files missing Trickplay.";
}

public sealed class ImportTask(ILibraryManager library, ITrickplayManager manager, ILogger<ImportTask> logger) : IScheduledTask {
    public string Name => "Previews · Import missing previews";
    public string Description => "Match preview images against local video frames. Existing Trickplay is preserved.";
    public string Key => "BttrPlayImport";
    public string Category => "Library";
    public IEnumerable<TaskTriggerInfo> GetDefaultTriggers() => Array.Empty<TaskTriggerInfo>();
    static readonly string Root = Path.GetDirectoryName(typeof(Plugin).Assembly.Location)!;
    static readonly string Engine = Path.Combine(Root,"engine","prepare.mjs");
    public async Task ExecuteAsync(IProgress<double> progress, CancellationToken ct) {
        if (!File.Exists(Engine)) throw new FileNotFoundException(Engine);
        var items=library.GetItemList(new InternalItemsQuery { Recursive=true, IsVirtualItem=false, IncludeItemTypes=[BaseItemKind.Movie, BaseItemKind.Episode] })
          .OfType<Video>().Where(v=>v is Movie or Episode && File.Exists(v.Path) && v.RunTimeTicks>0).ToList();
        var failed=0;
        var probes=Environment.GetEnvironmentVariable("BTTRPLAY_NODE")??"node";
        using(var check=Process.Start(new ProcessStartInfo(probes){UseShellExecute=false,ArgumentList={"-e","if(+process.versions.node.split('.')[0]<22)process.exit(1);require('node:child_process').execFileSync(process.env.BTTRPLAY_FFMPEG||'ffmpeg',['-version'],{stdio:'ignore'})"}})!){
            await check.WaitForExitAsync(ct);
            if(check.ExitCode!=0)throw new InvalidOperationException("Node 22+ or FFmpeg unavailable");
        }
        for(int n=0;n<items.Count;n++){
            ct.ThrowIfCancellationRequested();
            try { await Import(items[n],ct); }
            catch(OperationCanceledException){throw;}
            catch(Exception ex){failed++;logger.LogWarning("BttrPlay {Item} failed ({Reason})",items[n].Id,ex.GetType().Name);}
            progress.Report((n+1)*100.0/items.Count);
        }
        if(failed>0)throw new InvalidOperationException($"{failed} previews failed. Check Node, FFmpeg and permissions.");
    }
    async Task Import(Video v,CancellationToken ct){
        if((await manager.GetTrickplayResolutions(v.Id)).Count>0)return;
        var ep=v as Episode;
        if(ep!=null && (ep.Series==null || ep.ParentIndexNumber==null || ep.IndexNumber==null || ep.IndexNumberEnd>ep.IndexNumber))return;
        BaseItem title=ep==null?v:ep.Series;
        title.ProviderIds.TryGetValue("Tmdb",out var tmdb);
        title.ProviderIds.TryGetValue("Imdb",out var imdb);
        if(string.IsNullOrEmpty(tmdb)&&string.IsNullOrEmpty(imdb))return;
        var work=Directory.CreateTempSubdirectory("bttrplay-").FullName;
        try{
            var psi=new ProcessStartInfo(Environment.GetEnvironmentVariable("BTTRPLAY_NODE")??"node"){
                UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,WorkingDirectory=Root};
            psi.ArgumentList.Add(Engine);
            if(Environment.GetEnvironmentVariable("BTTRPLAY_BROWSER")!="1")psi.Environment["IRIS_TILES_HEADLESS"]="0";
            using var p=Process.Start(psi)!;
            using var reg=ct.Register(()=>{try{p.Kill(true);}catch{}});
            var request=new {work,file=v.Path,end=TimeSpan.FromTicks(v.RunTimeTicks!.Value).TotalSeconds,
              title=new {type=ep==null?"movie":"series",tmdb=string.IsNullOrEmpty(tmdb)?null:tmdb,imdb,season=ep?.ParentIndexNumber,episode=ep?.IndexNumber}};
            await p.StandardInput.WriteLineAsync(JsonSerializer.Serialize(request));p.StandardInput.Close();
            var output=await p.StandardOutput.ReadToEndAsync(ct);
            await p.WaitForExitAsync(ct);
            ct.ThrowIfCancellationRequested();
            if(p.ExitCode==3){logger.LogInformation("BttrPlay {Id} unavailable or unverified",v.Id);return;}
            if(p.ExitCode!=0)throw new InvalidOperationException("Engine failed");
            using var doc=JsonDocument.Parse(output);
            var d=doc.RootElement;
            int N(string k)=>d.GetProperty(k).GetInt32();
            var info=new TrickplayInfo{ItemId=v.Id,Width=N("width"),Height=N("height"),TileWidth=10,TileHeight=10,
                ThumbnailCount=N("count"),Interval=N("interval"),Bandwidth=N("bandwidth")};
            if(info.ThumbnailCount<1 || info.ThumbnailCount>20000 || info.Interval<1000 || info.Interval>60000)throw new InvalidDataException();
            var options=library.GetLibraryOptions(v);
            if(options==null)return;
            var dest=manager.GetTrickplayDirectory(v,10,10,info.Width,options.SaveTrickplayWithMedia);
            if(Directory.Exists(dest)||(await manager.GetTrickplayResolutions(v.Id)).Count>0)return;
            var staging=dest+".bttrplay-"+Guid.NewGuid().ToString("N");
            Directory.CreateDirectory(staging);
            try{
                for(int i=0;i<(info.ThumbnailCount+99)/100;i++)File.Copy(Path.Combine(work,"out",i+".jpg"),Path.Combine(staging,i+".jpg"));
                ct.ThrowIfCancellationRequested();
                Directory.Move(staging,dest);
                try{await manager.SaveTrickplayInfo(info);}
                catch{Directory.Move(dest,staging);throw;}
            }finally{if(Directory.Exists(staging))Directory.Delete(staging,true);}
            logger.LogInformation("BttrPlay {Id} source: {Source} sync {Shift}s",v.Id,d.GetProperty("source").GetString(),d.GetProperty("shift").GetDouble());
        }finally{if(Directory.Exists(work))Directory.Delete(work,true);}
    }
}

// Jellyfin 10.11 skips remote sources in its DTO even when local tiles exist.
// Opt in per installation and per immutable .strm file, leaving ordinary sources alone.
public sealed class Registration : IPluginServiceRegistrator {
    public void RegisterServices(IServiceCollection services, IServerApplicationHost host) {
        var policy=Path.Combine(Path.GetDirectoryName(typeof(Plugin).Assembly.Location)!,"local-streams.json");
        if(!File.Exists(policy))return;
        var descriptor=services.LastOrDefault(s=>s.ServiceType==typeof(ITrickplayManager));
        if(descriptor==null)return;
        using var json=JsonDocument.Parse(File.ReadAllText(policy));
        var files=json.RootElement.GetProperty("files").Deserialize<Dictionary<string,string>>()!;
        services.Add(new ServiceDescriptor(typeof(ITrickplayManager),sp=>{
            var inner=descriptor.ImplementationInstance??descriptor.ImplementationFactory?.Invoke(sp)
                ??ActivatorUtilities.CreateInstance(sp,descriptor.ImplementationType!);
            return new LocalManifest((ITrickplayManager)inner,files);
        },descriptor.Lifetime));
    }
}
internal sealed class LocalManifest(ITrickplayManager original,Dictionary<string,string> files) : ITrickplayManager {
    public async Task<Dictionary<string,Dictionary<int,TrickplayInfo>>> GetTrickplayManifest(BaseItem item){
        var result=await original.GetTrickplayManifest(item);
        if(item is not Video video)return result;
        foreach(var source in video.GetMediaSources(false)){
            if(!source.IsRemote||!Guid.TryParse(source.Id,out var id)||result.ContainsKey(source.Id))continue;
            var path=id==item.Id?item.Path:source.Path;
            if(path==null||!path.EndsWith(".strm",StringComparison.OrdinalIgnoreCase)||!files.TryGetValue(path,out var digest))continue;
            try{
                if(new FileInfo(path).Length>2048||!Convert.ToHexString(SHA256.HashData(await File.ReadAllBytesAsync(path))).Equals(digest,StringComparison.OrdinalIgnoreCase))continue;
            }catch(IOException){continue;}catch(UnauthorizedAccessException){continue;}
            var sizes=await original.GetTrickplayResolutions(id);
            if(sizes.Count>0)result[source.Id]=sizes;
        }
        return result;
    }
    public Task RefreshTrickplayDataAsync(Video v,bool r,LibraryOptions o,CancellationToken c)=>original.RefreshTrickplayDataAsync(v,r,o,c);
    public TrickplayInfo CreateTiles(IReadOnlyList<string> i,int w,TrickplayOptions o,string d)=>original.CreateTiles(i,w,o,d);
    public Task<Dictionary<int,TrickplayInfo>> GetTrickplayResolutions(Guid id)=>original.GetTrickplayResolutions(id);
    public Task<IReadOnlyList<TrickplayInfo>> GetTrickplayItemsAsync(int n,int o)=>original.GetTrickplayItemsAsync(n,o);
    public Task SaveTrickplayInfo(TrickplayInfo info)=>original.SaveTrickplayInfo(info);
    public Task DeleteTrickplayDataAsync(Guid id,CancellationToken c)=>original.DeleteTrickplayDataAsync(id,c);
    public Task<string> GetTrickplayTilePathAsync(BaseItem i,int w,int n,bool save)=>original.GetTrickplayTilePathAsync(i,w,n,save);
    public string GetTrickplayDirectory(BaseItem i,int x,int y,int w,bool save=false)=>original.GetTrickplayDirectory(i,x,y,w,save);
    public Task MoveGeneratedTrickplayDataAsync(Video v,LibraryOptions o,CancellationToken c)=>original.MoveGeneratedTrickplayDataAsync(v,o,c);
    public Task<string?> GetHlsPlaylist(Guid id,int w,string? key)=>original.GetHlsPlaylist(id,w,key);
}
