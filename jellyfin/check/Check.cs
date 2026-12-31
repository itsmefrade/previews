using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Numerics;
using System.Text.Json;
using System.Threading;
using Previews;

// Compares the engine with ONNX Runtime results, or runs a whole import without Jellyfin.
if(args[0]=="reference"){
    foreach(var file in args.Skip(1)){
        using var reader=new BinaryReader(File.OpenRead(file));
        int w=reader.ReadInt32(),h=reader.ReadInt32();
        byte[] rgb=reader.ReadBytes(w*h*3),result=new byte[rgb.Length*4];
        var engine=new Upscaler(w,h);
        engine.Run(rgb,result,default);
        double worst=0,sum=0;
        foreach(byte b in result){
            double error=Math.Abs(b/255.0-(double)reader.ReadHalf());
            worst=Math.Max(worst,error);sum+=error;
        }
        var clock=Stopwatch.StartNew();
        int runs=0;
        while(runs<5||clock.Elapsed.TotalSeconds<2){engine.Run(rgb,result,default);runs++;}
        Console.WriteLine($"{w}x{h}: max error {worst*255:F2}/255, mean {sum/result.Length*255:F3}/255, {clock.Elapsed.TotalSeconds/runs:F4} s, "+
            $"{Vector<float>.Count} lanes, {Math.Max(1,Environment.ProcessorCount/2)} threads");
        if(worst>2/255.0)return 1;
    }
    return 0;
}
// import <ffmpeg> <work> <video> <seconds> <tmdb> [upscale budget in seconds]
var native=new NativeEngine(args[1],args[2],new CancellationTokenSource(TimeSpan.FromMinutes(3)).Token,args[2]);
var prepared=await native.Prepare(args[3],double.Parse(args[4]),args[5],null,null,null);
if(prepared==null)return 3;
string? failure=null;
try{prepared=await native.Upscale(prepared,TimeSpan.FromSeconds(double.Parse(args[6])),default);}
catch(Exception e){failure=e.GetType().Name;}
Console.WriteLine(JsonSerializer.Serialize(new{prepared!.Width,prepared.Height,prepared.Count,prepared.Interval,prepared.Shift,prepared.Folder,prepared.Bandwidth,failure}));
return 0;
