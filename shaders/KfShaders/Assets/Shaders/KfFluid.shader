// Flowing liquid (a trial), drawn after the camera's own render: 0 each particle's front as a little sphere into a
// depth picture (eye depth; nearest wins) · 1 how much liquid there is front to back (added up) · 2 the depth smoothed
// (keeping edges between near and far apart), so the drops run together into one surface · 3 shaded over the picture
// where it's in front of what's really there: see-through and bending what's behind when clear, its colour when not,
// the sky mirrored at the edges and a crisp highlight.
Shader "Hidden/KeyframeStudio/Fluid"
{
    Properties
    {
        _MainTex ("", 2D) = "white" {}
    }
    CGINCLUDE
    #include "UnityCG.cginc"
    float _KfFluidR;
    float4 _KfFluidProj;        // the projection's x and y scale
    float4x4 _KfFluidCamToWorld;
    float4 _KfFluidBlurDir;
    float4 _KfFluidColor;       // rgb, a how opaque
    float4 _KfFluidLook;        // x gloss, y darken, z amount, w debug view (1 directions, 2 depth, 3 amount)
    sampler2D _MainTex;
    float4 _MainTex_TexelSize;
    sampler2D _KfFluidDepth;
    sampler2D _KfFluidThick;
    sampler2D_float _CameraDepthTexture;

    struct appdata { float4 vertex : POSITION; float2 uv : TEXCOORD0; };
    struct v2p { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; float3 vp : TEXCOORD1; };

    v2p vertSphere(appdata v)
    {
        v2p o;
        float3 c = mul(UNITY_MATRIX_V, float4(v.vertex.xyz, 1)).xyz;
        c.xy += v.uv * _KfFluidR * 1.35;
        o.vp = c;
        o.uv = v.uv;
        o.pos = mul(UNITY_MATRIX_P, float4(c, 1));
        return o;
    }

    struct depthOut { float4 col : SV_Target; float depth : SV_Depth; };

    depthOut fragDepth(v2p i)
    {
        float d2 = dot(i.uv, i.uv);
        if (d2 > 1) discard;
        float3 p = i.vp + float3(0, 0, sqrt(1 - d2) * _KfFluidR * 1.35);
        float4 c = mul(UNITY_MATRIX_P, float4(p, 1));
        depthOut o;
        o.col = float4(-p.z, 0, 0, 1);
        o.depth = c.z / c.w;
        return o;
    }

    float4 fragThick(v2p i) : SV_Target
    {
        float d2 = dot(i.uv, i.uv);
        if (d2 > 1) discard;
        return 2 * sqrt(1 - d2) * _KfFluidR * 1.35;
    }

    struct v2b { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };
    v2b vertBlit(appdata_img v)
    {
        v2b o;
        o.pos = UnityObjectToClipPos(v.vertex);
        o.uv = v.texcoord;
        return o;
    }

    // the amount of liquid smoothed (a plain blur, one direction)
    float4 fragBlurPlain(v2b i) : SV_Target
    {
        float2 stepUv = _KfFluidBlurDir.xy * _MainTex_TexelSize.xy * 3;
        float sum = 0, wsum = 0;
        [unroll]
        for (int k = -6; k <= 6; k++)
        {
            float w = exp(-k * k / 18.0);
            sum += tex2Dlod(_MainTex, float4(i.uv + stepUv * k, 0, 0)).r * w;
            wsum += w;
        }
        return sum / wsum;
    }

    // smoothed, one direction: nearby depths alike count, a step to something far doesn't (the edge stays)
    float4 fragBlur(v2b i) : SV_Target
    {
        float d0 = tex2D(_MainTex, i.uv).r;
        if (d0 <= 0) return 0;
        float px = _KfFluidR * _KfFluidProj.y * _ScreenParams.y * 0.5 / d0; // a particle's radius on screen
        float stepPx = clamp(round(px * 0.7), 1, 12); // whole pixels: a fraction rounds differently from pixel to pixel (a lattice)
        float2 stepUv = _KfFluidBlurDir.xy * _MainTex_TexelSize.xy * stepPx;
        float sigma = _KfFluidR * 4.0;
        float sum = 0, wsum = 0;
        [unroll]
        for (int k = -7; k <= 7; k++)
        {
            float d = tex2Dlod(_MainTex, float4(i.uv + stepUv * k, 0, 0)).r;
            if (d <= 0) continue;
            float dz = (d - d0) / sigma;
            float w = exp(-k * k / 24.0) * exp(-dz * dz);
            sum += d * w;
            wsum += w;
        }
        return sum / max(wsum, 1e-5);
    }

    float3 ViewPos(float2 uv, float d) { return float3((uv * 2 - 1) * d / _KfFluidProj.xy, -d); }

    float4 fragShade(v2b i) : SV_Target
    {
        float4 behind = tex2D(_MainTex, i.uv);
        float d = tex2D(_KfFluidDepth, i.uv).r;
        if (d <= 0) return behind;
        float scene = LinearEyeDepth(SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, i.uv));
        if (d > scene + _KfFluidR * 0.5) return behind;
        // the surface's direction, from how much liquid there is round it (smooth, like a height: the middle of a
        // stream stands up, its edges come down to the skin)
        float3 p = ViewPos(i.uv, d);
        float2 tx = _MainTex_TexelSize.xy * 2;
        float tr = tex2D(_KfFluidThick, i.uv + float2(tx.x, 0)).r, tl = tex2D(_KfFluidThick, i.uv - float2(tx.x, 0)).r;
        float tu = tex2D(_KfFluidThick, i.uv + float2(0, tx.y)).r, td = tex2D(_KfFluidThick, i.uv - float2(0, tx.y)).r;
        float span = 4 * d / _KfFluidProj.y * _MainTex_TexelSize.y; // four pixels, at this distance
        float3 n = normalize(float3(-(tr - tl) * 0.5 / span, -(tu - td) * 0.5 / span, 1));
        if (_KfFluidLook.w > 0.5 && _KfFluidLook.w < 1.5) return float4(n * 0.5 + 0.5, 1);
        if (_KfFluidLook.w > 1.5 && _KfFluidLook.w < 2.5) return float4(frac(d * 50).xxx, 1);
        if (_KfFluidLook.w > 2.5) return float4((tex2D(_KfFluidThick, i.uv).r / (_KfFluidR * 4)).xxx, 1);
        float3 V = normalize(-p);
        float ndv = saturate(dot(n, V));
        float thick = tex2D(_KfFluidThick, i.uv).r;
        float amount = _KfFluidLook.z;
        float opaque = _KfFluidColor.a;
        float gloss = _KfFluidLook.x;
        // through it: what's behind, bent by the surface
        float2 bend = n.xy * 0.02 * saturate(thick / (_KfFluidR * 6));
        float3 through = tex2D(_MainTex, i.uv - bend).rgb;
        through *= 1 - _KfFluidLook.y * 0.35 * (1 - opaque);
        // its own colour, lit softly from above
        float3 nw = mul((float3x3)_KfFluidCamToWorld, n);
        float lit = 0.72 + 0.35 * saturate(nw.y * 0.5 + 0.5);
        float body = saturate(sqrt(opaque) * (0.75 + 0.25 * saturate(thick / (_KfFluidR * 3))));
        float3 col = lerp(through, _KfFluidColor.rgb * lit, body);
        // the sky mirrored, more at grazing angles, and the crisp highlight
        float3 R = mul((float3x3)_KfFluidCamToWorld, reflect(-V, n));
        float sky = pow(saturate(R.y * 0.5 + 0.5), lerp(1.5, 8, gloss));
        float fres = 0.04 + 0.96 * pow(1 - ndv, 5);
        col += float3(0.92, 0.95, 1.0) * sky * fres * (0.25 + 0.6 * gloss);
        float hl = smoothstep(0.86, 0.96, dot(n, normalize(float3(-0.35, 0.6, 0.72))));
        col += hl * gloss * lerp(0.9, 0.55, opaque);
        // its thin edges fade into what's behind
        float a = smoothstep(_KfFluidR * 0.1, _KfFluidR * 1.2, thick) * amount;
        return float4(lerp(behind.rgb, col, a), behind.a);
    }
    ENDCG
    SubShader
    {
        Cull Off
        Pass
        {
            ZWrite On ZTest LEqual
            CGPROGRAM
            #pragma vertex vertSphere
            #pragma fragment fragDepth
            #pragma target 3.0
            ENDCG
        }
        Pass
        {
            ZWrite Off ZTest Always Blend One One
            CGPROGRAM
            #pragma vertex vertSphere
            #pragma fragment fragThick
            #pragma target 3.0
            ENDCG
        }
        Pass
        {
            ZWrite Off ZTest Always
            CGPROGRAM
            #pragma vertex vertBlit
            #pragma fragment fragBlur
            #pragma target 3.0
            ENDCG
        }
        Pass
        {
            ZWrite Off ZTest Always
            CGPROGRAM
            #pragma vertex vertBlit
            #pragma fragment fragShade
            #pragma target 3.0
            ENDCG
        }
        Pass
        {
            ZWrite Off ZTest Always
            CGPROGRAM
            #pragma vertex vertBlit
            #pragma fragment fragBlurPlain
            #pragma target 3.0
            ENDCG
        }
    }
    Fallback Off
}
