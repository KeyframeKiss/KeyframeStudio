// The air: ground fog (a layer from the floor up, wispy, drifting with the wind, parted where characters move through
// it), fog banks / clouds / steam placed in the scene, and the thin haze stage lights show up in (light beams). Lit by
// Studio's lights — spot, point and the sun — with forward scattering (brighter looking towards a light), shadowed by
// what's between the light and the air (for the sun and up to two spotlights), and by the scene's ambient light.
// Marched along each view ray up to the first surface, at a lower resolution, then put over the picture with an
// edge-aware upsample (fog doesn't bleed across a character's outline).
Shader "Hidden/KeyframeStudio/Volume"
{
    Properties
    {
        _MainTex ("", 2D) = "white" {}
        _KfVolTex ("", 2D) = "black" {}
        _KfReactTex ("", 2D) = "black" {}
        _KfNoise ("", 3D) = "gray" {}
        _KfShadow0 ("", 2D) = "white" {}
        _KfShadow1 ("", 2D) = "white" {}
        _KfShadow2 ("", 2D) = "white" {}
    }
    CGINCLUDE
    #include "KfCommon.cginc"
    #include "KfNoise.cginc"

    sampler2D _KfVolTex, _KfReactTex;
    sampler2D_float _CameraDepthTexture;
    sampler2D_float _KfShadow0, _KfShadow1, _KfShadow2;
    float4 _KfVolTex_TexelSize;

    float4x4 _KfInvProj;
    float4x4 _KfCamToWorld;
    float4 _KfVol;        // x steps, y longest ray (m), z time (s), w frame (jitter)
    float4 _KfHaze;       // x density (light beams' haze), y dust, z beams' strength
    float4 _KfMist;       // x density, y ground height, z thickness (m), w how quickly it thins above
    float4 _KfMist2;      // x wisps (0..1), y wisp size (m), z detail, w ambient light
    float4 _KfMistColor;  // rgb its colour, a forward scattering (0..0.9)
    float4 _KfMist3;      // x lights' strength in it, y parting strength, z overall brightness, w on (0/1)
    float4 _KfWind;       // xyz how far the air has moved (m), w turbulence
    float4 _KfReact;      // x field's corner x, y corner z, z size (m), w on (0/1)
    float4 _KfAmbient;    // rgb the scene's ambient light

    // lights: position (w reach), direction (w cos of half the cone), colour × strength, info (x type 0 spot 1 point
    // 2 sun, y in the haze (beam switch), z shadow map index or -1)
    float4 _KfLPos[8];
    float4 _KfLDir[8];
    float4 _KfLCol[8];
    float4 _KfLInfo[8];
    float4 _KfCounts;     // x lights, y volumes, z shadow maps

    // volumes: world → unit space (inside = within ±1), x shape (0 box, 1 sphere, 2 cloud, 3 steam), y density,
    // z softness, w wisps; colour (rgb) and rise (a, m/s)
    float4x4 _KfVMat[8];
    float4 _KfVA[8];
    float4 _KfVCol[8];

    // shadow maps: world → the light's clip space; x 1 ortho / 0 perspective, y depth scale (1 / far), z bias, w on
    float4x4 _KfSMat[3];
    float4 _KfSInfo[3];
    float4 _KfSFwd[3];    // xyz the light camera's forward, w -dot(forward, its position)

    float N3(float3 p) { return KfNz(p).r; }

    float Phase(float cosT, float g)
    {
        float g2 = g * g;
        return (1 - g2) / pow(max(1e-4, 1 + g2 - 2 * g * cosT), 1.5);
    }

    float ShadowAt(int i, float3 p)
    {
        float4 c = mul(_KfSMat[i], float4(p, 1));
        float2 uv = c.xy / c.w * 0.5 + 0.5;
        if (any(uv < 0) || any(uv > 1)) return 1;
        float d = (dot(_KfSFwd[i].xyz, p) + _KfSFwd[i].w) * _KfSInfo[i].y;
        float s = i == 0 ? tex2Dlod(_KfShadow0, float4(uv, 0, 0)).r : i == 1 ? tex2Dlod(_KfShadow1, float4(uv, 0, 0)).r : tex2Dlod(_KfShadow2, float4(uv, 0, 0)).r;
        return d - _KfSInfo[i].z > s ? 0 : 1;
    }

    // the density of everything at p: total extinction (x) and how much of it is lit by ambient (y), its colour
    float3 Air(float3 p, out float3 tint, out float hazeD)
    {
        tint = 0;
        hazeD = 0;
        float total = 0;
        // light beams' haze: even, with drifting dust
        if (_KfHaze.x > 0)
        {
            float dust = lerp(1, KfFbm((p + _KfWind.xyz) * 0.35, 0.3) * 1.8, _KfHaze.y);
            hazeD = _KfHaze.x * dust;
        }
        // the ground fog
        float mistD = 0;
        if (_KfMist3.w > 0.5)
        {
            float h = p.y - _KfMist.y;
            float layer = h <= 0 ? 1 : pow(saturate(1 - h / max(0.05, _KfMist.z)), max(0.2, _KfMist.w));
            if (layer > 0.001)
            {
                float3 q = p + _KfWind.xyz;
                float clear = 0;
                if (_KfReact.w > 0.5)
                {
                    float2 ruv = (p.xz - _KfReact.xy) / _KfReact.z;
                    if (all(ruv > 0) && all(ruv < 1))
                    {
                        float4 r = tex2Dlod(_KfReactTex, float4(ruv, 0, 0));
                        // the wake pushes the wisps along and clears the air near the ground
                        q.xz -= r.rg * 0.8;
                        float low = saturate(1.2 - h / max(0.4, _KfMist.z));
                        clear = saturate(r.b * _KfMist3.y) * low;
                    }
                }
                // turbulence: a slow churn on top of the drift
                float3 tq = mul(KfRotC, q) * 0.11;
                q += (float3(N3(tq + 0.5), N3(tq + 0.17), N3(tq + 0.83)) - 0.5) * _KfWind.w * 1.5;
                float3 wq = q / max(0.05, _KfMist2.y);
                float w = KfFbm(wq, _KfMist2.z);
                float wisp = lerp(1, saturate(w * 2.2 - 0.45), _KfMist2.x);
                // large patches: thicker banks here, thin or clear there (more of it the wispier it's set)
                float patch = lerp(1, lerp(0.25, 1.5, KfPatches(wq)), _KfMist2.x);
                mistD = _KfMist.x * layer * wisp * patch * (1 - clear);
            }
        }
        total = hazeD + mistD;
        tint = _KfMistColor.rgb * mistD;
        // placed fog banks, clouds and steam
        int nv = (int)_KfCounts.y;
        [loop] for (int k = 0; k < nv; k++)
        {
            float3 u = mul(_KfVMat[k], float4(p, 1)).xyz;
            float4 a = _KfVA[k];
            float edge = a.x < 0.5 ? max(abs(u.x), max(abs(u.y), abs(u.z))) : length(u);
            if (edge >= 1) continue;
            float soft = max(0.02, a.z);
            float shape = smoothstep(1, 1 - soft, edge);
            float3 q = p + _KfWind.xyz;
            float n;
            if (a.x > 2.5) // steam: wisps rising and thinning upward
            {
                q.y -= _KfVol.z * _KfVCol[k].a;
                n = saturate(KfFbm(q * 1.6, 1) * 2.4 - 0.7) * saturate(1.3 - (u.y * 0.5 + 0.5));
            }
            else if (a.x > 1.5) // cloud: billowing puffs
            {
                q.y -= _KfVol.z * _KfVCol[k].a;
                n = saturate(KfBillow(q * 0.35, 0.8) * 1.7 - 0.45);
            }
            else
            {
                q.y -= _KfVol.z * _KfVCol[k].a;
                n = KfFbm(q * 0.6, 0.6) * lerp(0.4, 1.4, KfPatches(q * 0.6));
            }
            float d = a.y * shape * lerp(1, saturate(n * 2 - 0.2), a.w);
            total += d;
            tint += _KfVCol[k].rgb * d;
        }
        return float3(total, mistD + (total - hazeD - mistD), 0);
    }

    // 0: march (lower resolution): rgb light scattered towards the camera, a how much of the scene still shows
    float4 fragMarch(v2f i) : SV_Target
    {
        float raw = SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, i.uvDepth);
        // how far to the first surface: along this pixel's view ray to the depth buffer's own eye depth (the camera's
        // projection gives only the ray's direction; its far plane can differ from the one the depth was written with)
        float4 farView = mul(_KfInvProj, float4(i.uvDepth * 2 - 1, 1, 1));
        float3 farV = farView.xyz / farView.w;
        bool sky = Linear01Depth(raw) > 0.9999;
        float dist = min(sky ? 1e5 : length(farV / max(1e-5, -farV.z) * LinearEyeDepth(raw)), _KfVol.y);
        float3 rayV = normalize(farV);
        float3 origin = mul(_KfCamToWorld, float4(0, 0, 0, 1)).xyz;
        float3 dir = normalize(mul((float3x3)_KfCamToWorld, rayV));

        int steps = (int)_KfVol.x;
        float stepLen = dist / steps;
        float2 px = floor(i.uv * _ScreenParams.xy) + _KfVol.w * float2(5.588238, 3.2);
        float jitter = frac(52.9829189 * frac(dot(px, float2(0.06711056, 0.00583715))));
        float3 acc = 0;
        float tr = 1;
        int nl = (int)_KfCounts.x;
        float g = _KfMistColor.a;
        [loop] for (int s = 0; s < steps; s++)
        {
            float t = (s + jitter) * stepLen;
            float3 p = origin + dir * t;
            float3 tint;
            float hazeD;
            float3 air = Air(p, tint, hazeD);
            float sigma = air.x;
            if (sigma < 1e-5) continue;
            float fogD = sigma - hazeD; // fog that takes ambient light (not the beams' haze)
            float3 fogCol = fogD > 1e-5 ? tint / max(1e-5, fogD) : 1;
            float3 inS = fogCol * fogD * _KfAmbient.rgb * _KfMist2.w;
            [loop] for (int k = 0; k < nl; k++)
            {
                float4 info = _KfLInfo[k];
                float3 toL;
                float atten;
                if (info.x > 1.5)
                {
                    toL = -_KfLDir[k].xyz;
                    atten = 1;
                }
                else
                {
                    float3 L = p - _KfLPos[k].xyz;
                    float dl = length(L);
                    if (dl > _KfLPos[k].w) continue;
                    toL = -L / max(dl, 1e-4);
                    atten = 1 - dl / _KfLPos[k].w;
                    atten *= atten;
                    if (info.x < 0.5) atten *= smoothstep(_KfLDir[k].w, lerp(_KfLDir[k].w, 1, 0.25), dot(-toL, _KfLDir[k].xyz));
                }
                if (atten < 1e-4) continue;
                if (info.z >= 0) atten *= ShadowAt((int)info.z, p);
                float ph = Phase(dot(dir, toL), g);
                // fog takes every light; the beams' haze only the lights whose beam is on
                float lit = fogD * _KfMist3.x + hazeD * info.y * _KfHaze.z;
                inS += _KfLCol[k].rgb * atten * ph * lit * (fogD > 1e-5 ? fogCol : 1);
            }
            // the beams' haze only lights up (it doesn't dim what's behind it); fog does both
            float sigmaExt = fogD;
            float ext = exp(-sigmaExt * stepLen);
            acc += tr * inS * (sigmaExt > 1e-4 ? (1 - ext) / sigmaExt : stepLen);
            tr *= ext;
            if (tr < 0.005) break;
        }
        return float4(acc * _KfMist3.z, tr);
    }

    // 1: over the picture: the low-resolution air, taken from the neighbours at the same depth as this pixel
    fixed4 fragCombine(v2f i) : SV_Target
    {
        fixed4 src = tex2D(_MainTex, i.uv);
        float here = LinearEyeDepth(SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, i.uvDepth));
        float2 ts = _KfVolTex_TexelSize.xy;
        float4 sum = 0;
        float wsum = 0;
        [unroll] for (int y = -1; y <= 1; y++)
        [unroll] for (int x = -1; x <= 1; x++)
        {
            float2 o = float2(x, y) * ts;
            float dn = LinearEyeDepth(SAMPLE_DEPTH_TEXTURE_LOD(_CameraDepthTexture, float4(i.uvDepth + o, 0, 0)));
            float w = exp(-abs(dn - here) / max(0.05, here * 0.05)) * (x == 0 && y == 0 ? 2 : 1);
            sum += tex2Dlod(_KfVolTex, float4(i.uv + o, 0, 0)) * w;
            wsum += w;
        }
        float4 v = sum / max(wsum, 1e-4);
        return fixed4(src.rgb * v.a + v.rgb, src.a);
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
