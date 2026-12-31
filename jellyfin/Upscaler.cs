using System;
using System.Collections.Generic;
using System.IO;
using System.Numerics;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace Previews;

// Runs 2xLiveActionV1_SPAN (models/NOTICE) on the CPU for one picture size.
// Pixels are stored with their channels together and a border of zeros around the picture,
// so three neighbouring pixels of a row form one run of inputs.
internal sealed unsafe class Upscaler
{
    public const int MaxWidth=320;
    const int Channels=48;
    static readonly int Lanes=Vector<float>.Count,Block=Lanes*3;
    static readonly Lazy<Layer[]> Weights=new(Load);

    sealed class Layer {
        public int Rows,Run;
        public required float[] Values,Bias;
    }
    enum Then { Nothing,Silu,Gate }

    readonly int width,height;
    readonly float* image;
    readonly float*[] planes=new float*[8];
    readonly List<float[]> memory=new();
    readonly ParallelOptions parallel=new(){MaxDegreeOfParallelism=Math.Max(1,Environment.ProcessorCount/2)};

    public Upscaler(int width,int height){
        if(width<1||height<1||width>MaxWidth||height>MaxWidth)throw new ArgumentOutOfRangeException(nameof(width));
        if(Channels%Block!=0)throw new PlatformNotSupportedException();
        this.width=width;this.height=height;
        image=Zeros((width+2)*(height+2)*3);
        for(int i=0;i<planes.Length;i++)planes[i]=Zeros((width+2)*(height+2)*Channels);
    }
    float* Zeros(int count){
        var array=GC.AllocateArray<float>(count+16,pinned:true);
        memory.Add(array);
        var address=(nint)Unsafe.AsPointer(ref MemoryMarshal.GetArrayDataReference(array));
        return (float*)((address+63)&~63);
    }

    static Layer[] Load(){
        using var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("upscaler.bin")??throw new InvalidDataException();
        using var reader=new BinaryReader(stream);
        if(reader.ReadInt32()!=0x4e415053)throw new InvalidDataException();
        var layers=new Layer[reader.ReadInt32()];
        for(int n=0;n<layers.Length;n++){
            int outputs=reader.ReadInt32(),inputs=reader.ReadInt32(),rows=reader.ReadInt32(),columns=reader.ReadInt32();
            int run=columns*inputs,padded=(outputs+Block-1)/Block*Block;
            var values=GC.AllocateArray<float>(padded*rows*run,pinned:true);
            var bias=GC.AllocateArray<float>(padded,pinned:true);
            // Group by output block, then row, then input. Each step of the kernel reads one block.
            for(int o=0;o<outputs;o++)for(int i=0;i<inputs;i++)for(int y=0;y<rows;y++)for(int x=0;x<columns;x++)
                values[(o/Block*rows*run+y*run+x*inputs+i)*Block+o%Block]=(float)reader.ReadHalf();
            for(int o=0;o<outputs;o++)bias[o]=(float)reader.ReadHalf();
            layers[n]=new(){Rows=rows,Run=run,Values=values,Bias=bias};
        }
        return layers;
    }

    // rgb: width*height*3 bytes. output: twice the size in both directions.
    public void Run(byte[] rgb,byte[] output,CancellationToken ct){
        if(rgb.Length!=width*height*3||output.Length!=rgb.Length*4)throw new ArgumentException("Unexpected picture size.");
        parallel.CancellationToken=ct;
        for(int y=0;y<height;y++){
            float* row=image+((y+1)*(width+2)+1)*3;
            for(int i=0;i<width*3;i++)row[i]=rgb[y*width*3+i]/255f;
        }
        // The last stage joins the first features with those of blocks one and six.
        float* first=planes[0],one=planes[1],six=planes[2],a=planes[3],b=planes[4],current=planes[5],next=planes[6],last=planes[7];
        var layers=Weights.Value;
        Convolve(layers[0],image,3,first,Then.Nothing);
        float* input=first;
        for(int block=0;block<6;block++){
            float* early=block==5?six:a,result=block==0?one:next;
            Convolve(layers[block*3+1],input,Channels,early,Then.Silu);
            Convolve(layers[block*3+2],early,Channels,b,Then.Silu);
            Convolve(layers[block*3+3],b,Channels,result,Then.Gate,input);
            if(block>0){float* used=current;current=next;next=used;}
            input=result;
        }
        Convolve(layers[19],input,Channels,last,Then.Nothing);
        Join(layers[20],[(nint)first,(nint)last,(nint)one,(nint)six],a);
        Convolve(layers[21],a,Channels,b,Then.Nothing);
        for(int y=0;y<height*2;y++)for(int x=0;x<width*2;x++)for(int c=0;c<3;c++)
            output[(y*width*2+x)*3+c]=(byte)(Math.Clamp(Row(b,y/2)[x/2*Channels+c*4+y%2*2+x%2],0f,1f)*255f+.5f);
    }
    float* Row(float* plane,int y)=>plane+((y+1)*(width+2)+1)*Channels;

    void Convolve(Layer layer,float* input,int stride,float* output,Then then,float* skip=null){
        fixed(float* values=layer.Values,bias=layer.Bias){
            float* v=values,add=bias;
            Parallel.For(0,height,parallel,y=>{
                float* row=Row(output,y);
                for(int o=0;o<layer.Bias.Length;o+=Block)
                    for(int k=0;k<3;k++)
                        Kernel(input+(y+k)*(width+2)*stride,stride,layer.Run,v+(o*3+k*Block)*layer.Run,k==0?add+o:null,row+o,width);
                if(then==Then.Silu)Silu(row,width*Channels);
                if(then==Then.Gate)Gate(row,Row(skip,y),width*Channels);
            });
        }
    }
    void Join(Layer layer,nint[] inputs,float* output){
        fixed(float* values=layer.Values,bias=layer.Bias){
            float* v=values,add=bias;
            Parallel.For(0,height,parallel,y=>{
                for(int o=0;o<Channels;o+=Block)
                    for(int k=0;k<inputs.Length;k++)
                        Kernel(Row((float*)inputs[k],y),Channels,Channels,v+o*layer.Run+k*Channels*Block,k==0?add+o:null,Row(output,y)+o,width);
            });
        }
    }

    // Adds `run` weighted inputs to one block of outputs for each pixel of a row, four pixels at a time.
    [MethodImpl(MethodImplOptions.AggressiveOptimization)]
    static void Kernel(float* input,int stride,int run,float* weights,float* bias,float* output,int count){
        int n=Vector<float>.Count,x=0;
        for(;x+4<=count;x+=4,input+=4*stride,output+=4*Channels){
            float* i0=input,i1=i0+stride,i2=i1+stride,i3=i2+stride;
            float* o0=output,o1=o0+Channels,o2=o1+Channels,o3=o2+Channels;
            float* s0=bias==null?o0:bias,s1=bias==null?o1:bias,s2=bias==null?o2:bias,s3=bias==null?o3:bias;
            Vector<float> a0=Vector.Load(s0),a1=Vector.Load(s0+n),a2=Vector.Load(s0+2*n),
                b0=Vector.Load(s1),b1=Vector.Load(s1+n),b2=Vector.Load(s1+2*n),
                c0=Vector.Load(s2),c1=Vector.Load(s2+n),c2=Vector.Load(s2+2*n),
                d0=Vector.Load(s3),d1=Vector.Load(s3+n),d2=Vector.Load(s3+2*n);
            float* w=weights;
            for(int i=0;i<run;i++,w+=3*n){
                Vector<float> w0=Vector.Load(w),w1=Vector.Load(w+n),w2=Vector.Load(w+2*n);
                var p=new Vector<float>(i0[i]);
                a0=Vector.MultiplyAddEstimate(p,w0,a0);a1=Vector.MultiplyAddEstimate(p,w1,a1);a2=Vector.MultiplyAddEstimate(p,w2,a2);
                p=new Vector<float>(i1[i]);
                b0=Vector.MultiplyAddEstimate(p,w0,b0);b1=Vector.MultiplyAddEstimate(p,w1,b1);b2=Vector.MultiplyAddEstimate(p,w2,b2);
                p=new Vector<float>(i2[i]);
                c0=Vector.MultiplyAddEstimate(p,w0,c0);c1=Vector.MultiplyAddEstimate(p,w1,c1);c2=Vector.MultiplyAddEstimate(p,w2,c2);
                p=new Vector<float>(i3[i]);
                d0=Vector.MultiplyAddEstimate(p,w0,d0);d1=Vector.MultiplyAddEstimate(p,w1,d1);d2=Vector.MultiplyAddEstimate(p,w2,d2);
            }
            Vector.Store(a0,o0);Vector.Store(a1,o0+n);Vector.Store(a2,o0+2*n);
            Vector.Store(b0,o1);Vector.Store(b1,o1+n);Vector.Store(b2,o1+2*n);
            Vector.Store(c0,o2);Vector.Store(c1,o2+n);Vector.Store(c2,o2+2*n);
            Vector.Store(d0,o3);Vector.Store(d1,o3+n);Vector.Store(d2,o3+2*n);
        }
        for(;x<count;x++,input+=stride,output+=Channels){
            float* s=bias==null?output:bias,w=weights;
            Vector<float> a0=Vector.Load(s),a1=Vector.Load(s+n),a2=Vector.Load(s+2*n);
            for(int i=0;i<run;i++,w+=3*n){
                var p=new Vector<float>(input[i]);
                a0=Vector.MultiplyAddEstimate(p,Vector.Load(w),a0);
                a1=Vector.MultiplyAddEstimate(p,Vector.Load(w+n),a1);
                a2=Vector.MultiplyAddEstimate(p,Vector.Load(w+2*n),a2);
            }
            Vector.Store(a0,output);Vector.Store(a1,output+n);Vector.Store(a2,output+2*n);
        }
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    static Vector<float> Sigmoid(Vector<float> x){
        // exp(-x) as 2^k * e^r with |r| <= ln(2)/2.
        x=Vector.Min(Vector.Max(-x,new Vector<float>(-87f)),new Vector<float>(87f));
        var k=Vector.Floor(x*1.44269504f+new Vector<float>(.5f));
        var r=x-k*.693359375f+k*2.12194440e-4f;
        var e=new Vector<float>(1f/720);
        e=e*r+new Vector<float>(1f/120);
        e=e*r+new Vector<float>(1f/24);
        e=e*r+new Vector<float>(1f/6);
        e=e*r+new Vector<float>(.5f);
        e=e*r+Vector<float>.One;
        e=e*r+Vector<float>.One;
        var power=Vector.AsVectorSingle(Vector.ShiftLeft(Vector.ConvertToInt32(k)+new Vector<int>(127),23));
        return Vector<float>.One/(Vector<float>.One+e*power);
    }
    [MethodImpl(MethodImplOptions.AggressiveOptimization)]
    static void Silu(float* row,int count){
        for(int i=0;i<count;i+=Vector<float>.Count){
            var x=Vector.Load(row+i);
            Vector.Store(x*Sigmoid(x),row+i);
        }
    }
    [MethodImpl(MethodImplOptions.AggressiveOptimization)]
    static void Gate(float* row,float* skip,int count){
        for(int i=0;i<count;i+=Vector<float>.Count){
            var x=Vector.Load(row+i);
            Vector.Store((x+Vector.Load(skip+i))*(Sigmoid(x)-new Vector<float>(.5f)),row+i);
        }
    }
}
