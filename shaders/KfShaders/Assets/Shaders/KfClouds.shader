// Sky clouds: a layer of clouds over the map, wherever the sky shows (anything further than the sky distance counts as
// sky: many maps have a sky dome). Billowing shapes from the noise texture, drifting with the wind, lit by the sun
// (a few steps towards it for their own shadow, brighter around the sun) and the sky's own light.
Shader "Hidden/KeyframeStudio/Clouds"
{
    Properties
    {
        _MainTex ("", 2D) = "white" {}
        _KfCloudTex ("", 2D) = "black" {}
        _KfNoise ("", 3D) = "gray" {}
    }
    CGINCLUDE
    #include "KfCommon.cginc"
    #include "KfNoise.cginc"

    sampler2D _KfCloudTex;
    float4 _KfCloudTex_TexelSize;
    sampler2D_float _CameraDepthTexture;
    float4x4 _KfInvProj;
    float4x4 _KfCamToWorld;
    float4 _KfCloud;      // x coverage, y base height (m), z thickness (m), w softness
    float4 _KfCloud2;     // x size (km), y density, z steps, w sky distance (m)
    float4 _KfCloudWind;  // xz drift (m), w time
    float4 _KfSunDir;     // xyz towards the sun
    float4 _KfSunCol;     // rgb
    float4 _KfSkyCol;     // rgb the sky's light (cloud shadows), a horizon fade
    float4 _KfCloudTint;  // rgb

    float CloudD(float3 p)
    {
        float h = saturate((p.y - _KfCloud.y) / max(1, _KfCloud.z));
        // rounded bottoms, softer tops
        float profile = saturate(h * 6) * saturate((1 - h) * 2.2);
        float scale = 1 / max(0.05, _KfCloud2.x * 1000);
        float3 q = float3(p.x + _KfCloudWind.x, p.y * 0.6, p.z + _KfCloudWind.z) * scale;
        float base = KfBillow(q, 0.35);
        // weather: some stretches of sky fuller, others clearing
        float cov = saturate(_KfCloud.x + (KfPatches(q * 0.6) - 0.5) * 0.55);
        float d = saturate((base - (1 - cov)) / max(0.05, _KfCloud.w)) * profile;
        if (d > 0)
        {
            // wispy, eroded edges, turned off the grid and drifting a little on their own
            // (no finer than this: smaller detail can't be seen that far away and only sparkles)
            float e = 1 - KfNz(mul(KfRotA, q) * 4.37 + _KfCloudWind.w * 0.002).a;
            d = saturate(d - e * 0.32 * (1 - d));
        }
        return d * _KfCloud2.y;
    }

    // 0: march (lower resolution): rgb light, a how much cloud
    float4 fragMarch(v2f i) : SV_Target
    {
        float raw = SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, i.uvDepth);
        float4 farView = mul(_KfInvProj, float4(i.uvDepth * 2 - 1, 1, 1));
        float3 farV = farView.xyz / farView.w;
        float d01 = Linear01Depth(raw);
        float sceneDist = length(farV / max(1e-5, -farV.z) * LinearEyeDepth(raw));
        if (d01 < 0.9999 && sceneDist < _KfCloud2.w) return 0; // something in front of the sky
        float3 origin = mul(_KfCamToWorld, float4(0, 0, 0, 1)).xyz;
        float3 dir = normalize(mul((float3x3)_KfCamToWorld, normalize(farV)));
        // the layer between its base and top: looking up from below, down from above, or from inside it
        if (abs(dir.y) < 0.004) return 0;
        float ta = (_KfCloud.y - origin.y) / dir.y, tb = (_KfCloud.y + _KfCloud.z - origin.y) / dir.y;
        float t0 = max(0, min(ta, tb)), t1 = max(0, max(ta, tb));
        if (t1 <= t0) return 0;
        t1 = min(t1, t0 + 40000);
        // more steps for a long way through the layer (looking towards the horizon), within a cap
        int steps = (int)min(_KfCloud2.z * 2, _KfCloud2.z * (0.6 + 0.4 * saturate((t1 - t0) / max(1, _KfCloud.z * 3))));
        float stepLen = (t1 - t0) / steps;
        float2 px = floor(i.uv * _ScreenParams.xy);
        float jitter = frac(52.9829189 * frac(dot(px, float2(0.06711056, 0.00583715))));
        float3 acc = 0;
        float tr = 1;
        float cosS = dot(dir, _KfSunDir.xyz);
        float silver = 1 + 2.5 * pow(saturate(cosS), 8) + 0.6 * pow(saturate(cosS), 2);
        [loop] for (int s = 0; s < steps; s++)
        {
            float3 p = origin + dir * (t0 + (s + jitter) * stepLen);
            float d = CloudD(p);
            if (d < 1e-3) continue;
            // towards the sun: how much cloud is in the way
            float toSun = 0;
            [unroll] for (int k = 1; k <= 4; k++) toSun += CloudD(p + _KfSunDir.xyz * (_KfCloud.z * 0.18 * k));
            float beer = exp(-toSun * 0.9);
            float powder = 1 - exp(-d * 2);
            float3 light = _KfSunCol.rgb * beer * powder * silver * 1.4 + _KfSkyCol.rgb * (0.55 + 0.45 * saturate((p.y - _KfCloud.y) / _KfCloud.z));
            float ext = exp(-d * stepLen * 0.012);
            acc += tr * light * _KfCloudTint.rgb * (1 - ext);
            tr *= ext;
            if (tr < 0.01) break;
        }
        // thinner towards the horizon (into the haze)
        float fade = saturate(abs(dir.y) * _KfSkyCol.a);
        return float4(acc * fade, (1 - tr) * fade);
    }

    // 1: over the sky
    fixed4 fragCombine(v2f i) : SV_Target
    {
        fixed4 src = tex2D(_MainTex, i.uv);
        // only over the sky (the low-resolution clouds mustn't spill onto a roof or a character's outline)
        float raw = SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, i.uvDepth);
        float d01 = Linear01Depth(raw);
        float4 farView = mul(_KfInvProj, float4(i.uvDepth * 2 - 1, 1, 1));
        float3 farV = farView.xyz / farView.w;
        if (d01 < 0.9999 && length(farV / max(1e-5, -farV.z) * LinearEyeDepth(raw)) < _KfCloud2.w) return src;
        // a soft gather of the low-resolution clouds: smooth, without the march's grain
        float2 t = _KfCloudTex_TexelSize.xy;
        float4 c = tex2D(_KfCloudTex, i.uv) * 0.28;
        c += (tex2D(_KfCloudTex, i.uv + float2(t.x, t.y) * 0.9) + tex2D(_KfCloudTex, i.uv + float2(-t.x, t.y) * 0.9)
            + tex2D(_KfCloudTex, i.uv + float2(t.x, -t.y) * 0.9) + tex2D(_KfCloudTex, i.uv + float2(-t.x, -t.y) * 0.9)) * 0.12;
        c += (tex2D(_KfCloudTex, i.uv + float2(t.x * 1.8, 0)) + tex2D(_KfCloudTex, i.uv - float2(t.x * 1.8, 0))
            + tex2D(_KfCloudTex, i.uv + float2(0, t.y * 1.8)) + tex2D(_KfCloudTex, i.uv - float2(0, t.y * 1.8))) * 0.06;
        return fixed4(src.rgb * (1 - c.a) + c.rgb, src.a);
    }
    ENDCG

    SubShader
    {
        ZTest Always Cull Off ZWrite Off
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragMarch
            #pragma target 4.0
            #pragma exclude_renderers d3d9 d3d11_9x gles
            ENDCG }
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragCombine
            #pragma target 4.0
            #pragma exclude_renderers d3d9 d3d11_9x gles
            ENDCG }
    }
    Fallback Off
}
