// Lens flare: bright parts of the picture throw ghosts and a halo across the frame (mirrored through the centre, like
// light bouncing between a lens's elements), with colour fringes; and flares drawn at Studio's lights themselves —
// a glow, a starburst, an anamorphic streak and a few small ghosts — that fade when the light is hidden behind something.
// Lens dirt (a picture of smudges and dust) lights up wherever either falls on it.
Shader "Hidden/KeyframeStudio/Flare"
{
    Properties
    {
        _MainTex ("", 2D) = "white" {}
        _KfFlareTex ("", 2D) = "black" {}
        _KfDirtTex ("", 2D) = "black" {}
        _KfOccTex ("", 2D) = "white" {}
    }
    CGINCLUDE
    #include "KfCommon.cginc"

    sampler2D _KfFlareTex, _KfDirtTex, _KfOccTex;
    sampler2D_float _CameraDepthTexture;
    float4 _KfFlarePre;    // x threshold, y softness, z brightest allowed
    float4 _KfFlareGhost;  // x ghosts, y spacing, z halo strength, w halo size
    float4 _KfFlareLook;   // x chroma, y intensity, z aspect (w / h)
    float4 _KfFlareTint;
    float4 _KfBlurDir;     // xy one texel along the blur
    float4 _KfDirt;        // x amount (0 = none)

    // the lights: xy where on screen (uv), z depth along the view (metres; < 0 for a far sun), w fade (off screen)
    float4 _KfLPos[8];
    float4 _KfLCol[8];     // rgb colour × strength, a size
    float4 _KfLights;      // x count, y size, z rays, w streak
    float4 _KfLights2;     // x ghosts, y aspect, z occlusion radius (uv), w rotation of the rays

    float3 Box4(sampler2D t, float2 uv, float4 texel)
    {
        float4 o = texel.xyxy * float4(-1, -1, 1, 1);
        return (tex2D(t, uv + o.xy).rgb + tex2D(t, uv + o.zy).rgb + tex2D(t, uv + o.xw).rgb + tex2D(t, uv + o.zw).rgb) * 0.25;
    }

    // 0: the bright parts (half size)
    fixed4 fragPre(v2f i) : SV_Target
    {
        float3 c = Box4(_MainTex, i.uv, _MainTex_TexelSize);
        float br = max(c.r, max(c.g, c.b));
        float knee = max(1e-4, _KfFlarePre.x * _KfFlarePre.y);
        float soft = clamp(br - _KfFlarePre.x + knee, 0, 2 * knee);
        soft = soft * soft / (4 * knee + 1e-5);
        float keep = max(soft, br - _KfFlarePre.x) / max(br, 1e-5);
        return fixed4(min(c * keep, _KfFlarePre.z), 1);
    }

    // 1: half again
    fixed4 fragDown(v2f i) : SV_Target { return fixed4(Box4(_MainTex, i.uv, _MainTex_TexelSize), 1); }

    // a colour from a position along the lens (the ghosts' coatings)
    float3 Spectrum(float x)
    {
        return saturate(float3(abs(x * 6 - 3) - 1, 2 - abs(x * 6 - 2), 2 - abs(x * 6 - 4))) * 0.6 + 0.4;
    }

    float3 Fringed(float2 uv, float2 dir, float amount)
    {
        float2 o = dir * amount;
        return float3(tex2D(_MainTex, uv + o).r, tex2D(_MainTex, uv).g, tex2D(_MainTex, uv - o).b);
    }

    // 2: ghosts and halo, from the bright parts mirrored through the centre
    fixed4 fragFeatures(v2f i) : SV_Target
    {
        float2 uv = 1 - i.uv;
        float2 toC = (0.5 - uv) * _KfFlareGhost.y;
        float2 dir = normalize(toC + 1e-5);
        float chroma = _KfFlareLook.x * 0.012;
        float3 acc = 0;
        int n = (int)_KfFlareGhost.x;
        [unroll] for (int k = 0; k < 8; k++)
        {
            if (k >= n) break;
            float2 o = frac(uv + toC * k);
            float w = pow(saturate(1 - length((0.5 - o) * float2(_KfFlareLook.z, 1)) / 0.75), 8);
            acc += Fringed(o, dir, chroma) * w * Spectrum(frac(k * 0.37 + 0.15));
        }
        // the halo: a ring at a set distance from the centre
        float2 haloVec = dir * _KfFlareGhost.w;
        float2 ho = frac(uv + haloVec);
        float hw = pow(saturate(1 - length((0.5 - ho) * float2(_KfFlareLook.z, 1)) / 0.75), 4);
        acc += Fringed(ho, dir, chroma * 2) * hw * _KfFlareGhost.z;
        return fixed4(acc, 1);
    }

    // 3: a soft blur along one direction
    fixed4 fragBlur(v2f i) : SV_Target
    {
        float2 d = _KfBlurDir.xy;
        float3 c = tex2D(_MainTex, i.uv).rgb * 0.2270270;
        c += (tex2D(_MainTex, i.uv + d * 1.3846154).rgb + tex2D(_MainTex, i.uv - d * 1.3846154).rgb) * 0.3162162;
        c += (tex2D(_MainTex, i.uv + d * 3.2307692).rgb + tex2D(_MainTex, i.uv - d * 3.2307692).rgb) * 0.0702703;
        return fixed4(c, 1);
    }

    float Dirt(float2 uv) { return tex2D(_KfDirtTex, uv).r; }

    // 4: onto the picture
    fixed4 fragCombine(v2f i) : SV_Target
    {
        fixed4 src = tex2D(_MainTex, i.uv);
        float3 f = tex2D(_KfFlareTex, i.uv).rgb * _KfFlareLook.y * _KfFlareTint.rgb;
        f *= 1 + Dirt(i.uv) * _KfDirt.x * 3;
        return fixed4(src.rgb + f, src.a);
    }

    // 5: how much of each light shows (one texel per light): the depth around it against its own
    fixed4 fragOcclusion(v2f i) : SV_Target
    {
        int k = (int)floor(i.uv.x * 8);
        float4 p = _KfLPos[k];
        if (k >= (int)_KfLights.x) return 0;
        float2 uvd = p.xy; // given in the depth texture's space (never flipped)
        float r = _KfLights2.z;
        float seen = 0;
        [unroll] for (int y = -2; y <= 2; y++)
        [unroll] for (int x = -2; x <= 2; x++)
        {
            float2 q = uvd + float2(x, y) * r * 0.5 * float2(1 / _KfLights2.y, 1);
            float raw = SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, q);
            float eye = LinearEyeDepth(raw);
            bool sky = Linear01Depth(raw) > 0.9999;
            bool clear = p.z < 0 ? sky : eye > p.z - 0.05;
            bool inside = all(q > 0) && all(q < 1);
            seen += (clear && inside) ? 1 : 0;
        }
        return seen / 25;
    }

    // 6: the lights' own flares, added onto the picture
    fixed4 fragLights(v2f i) : SV_Target
    {
        fixed4 src = tex2D(_MainTex, i.uv);
        float aspect = _KfLights2.y;
        float3 acc = 0;
        int n = (int)_KfLights.x;
        [unroll] for (int k = 0; k < 8; k++)
        {
            if (k >= n) break;
            float vis = tex2D(_KfOccTex, float2((k + 0.5) / 8, 0.5)).r * _KfLPos[k].w;
            if (vis <= 0.001) continue;
            float2 lp = _KfLPos[k].xy;
        #if UNITY_UV_STARTS_AT_TOP
            if (_MainTex_TexelSize.y < 0) lp.y = 1 - lp.y;
        #endif
            float s = _KfLights.y * _KfLCol[k].a;
            float2 d = (i.uv - lp) * float2(aspect, 1);
            float r = length(d);
            float core = exp(-r * r / (s * s * 0.0025 + 1e-6));
            float glow = exp(-r / (s * 0.18 + 1e-5)) * 0.35;
            float ang = atan2(d.y, d.x) + _KfLights2.w;
            float rays = (pow(abs(cos(ang * 3)), 60) + pow(abs(cos(ang * 3 + 0.52)), 90) * 0.6) * exp(-r / (s * 0.5 + 1e-5)) * _KfLights.z;
            float streak = exp(-abs(d.y) / (s * 0.006 + 1e-5)) * exp(-abs(d.x) / (s * 1.2 + 1e-5)) * _KfLights.w;
            float3 light = _KfLCol[k].rgb;
            float3 c = light * (core + glow + rays) + light * float3(0.55, 0.75, 1) * streak;
            // ghosts: small discs along the line through the centre
            if (_KfLights2.x > 0)
            {
                float g[4] = { -0.35, -0.75, 0.3, -1.25 };
                float gr[4] = { 0.035, 0.06, 0.02, 0.09 };
                [unroll] for (int j = 0; j < 4; j++)
                {
                    float2 gp = 0.5 + (lp - 0.5) * g[j];
                    float gd = length((i.uv - gp) * float2(aspect, 1));
                    float disc = smoothstep(gr[j] * s * 6, gr[j] * s * 4.5, gd);
                    c += light * Spectrum(frac(j * 0.29 + 0.1)) * disc * 0.08 * _KfLights2.x;
                }
            }
            acc += c * vis;
        }
        acc *= 1 + Dirt(i.uv) * _KfDirt.x * 3;
        return fixed4(src.rgb + acc, src.a);
    }
    ENDCG

    SubShader
    {
        ZTest Always Cull Off ZWrite Off
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragPre
            #pragma target 3.0
            ENDCG }
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragDown
            #pragma target 3.0
            ENDCG }
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragFeatures
            #pragma target 3.0
            ENDCG }
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragBlur
            #pragma target 3.0
            ENDCG }
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragCombine
            #pragma target 3.0
            ENDCG }
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragOcclusion
            #pragma target 3.0
            ENDCG }
        Pass { CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragLights
            #pragma target 3.0
            ENDCG }
    }
    Fallback Off
}
