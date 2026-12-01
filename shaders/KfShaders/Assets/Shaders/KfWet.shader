// Wetness, step 2 (on the finished picture): where a wet part is the nearest thing, the colour darkens (wet things soak
// up light) and gets a sharp gloss from the lights and a soft sheen at grazing angles. Works whatever shader is used.
Shader "Hidden/KeyframeStudio/Wet"
{
    Properties
    {
        _MainTex ("", 2D) = "white" {}
        _KfWetGeo ("", 2D) = "black" {}
        _KfWetLookTex ("", 2D) = "black" {}
    }
    SubShader
    {
        ZTest Always Cull Off ZWrite Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #include "KfCommon.cginc"

            sampler2D_float _CameraDepthTexture;
            sampler2D _KfWetGeo;
            sampler2D _KfWetLookTex;
            float4x4 _KfInvProj;
            float4x4 _KfCamToWorld;
            float4 _KfWLPos[4];  // xyz position, w type (0 point, 1 spot, 2 directional)
            float4 _KfWLDir[4];  // xyz direction it shines, w cos of the cone's edge (spot)
            float4 _KfWLCol[4];  // rgb colour × intensity, w range (m)
            float _KfWLCount;

            float3 Unoct(float2 e)
            {
                e = e * 2 - 1;
                float3 n = float3(e.xy, 1 - abs(e.x) - abs(e.y));
                if (n.z < 0) n.xy = (1 - abs(n.yx)) * (n.xy >= 0 ? 1 : -1);
                return normalize(n);
            }

            float4 frag(v2f i) : SV_Target
            {
                float4 src = tex2D(_MainTex, i.uv);
                float4 g = tex2D(_KfWetGeo, i.uv);
                float depth = g.z;
                float wet = g.w;
                if (depth <= 0.0001 || wet < 0.004) return src;
                // only where the view shows that very surface, not through something in front
                float scene = LinearEyeDepth(SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, i.uvDepth));
                if (abs(scene - depth) > depth * 0.006 + 0.006) return src;
                float2 look = tex2D(_KfWetLookTex, i.uv).rg; // gloss, darken
                float4 ray = mul(_KfInvProj, float4(i.uv * 2 - 1, 1, 1));
                float3 vpos = ray.xyz / ray.w;
                vpos *= depth / max(1e-5, -vpos.z);
                float3 wp = mul(_KfCamToWorld, float4(vpos, 1)).xyz;
                float3 eye = mul(_KfCamToWorld, float4(0, 0, 0, 1)).xyz;
                float3 V = normalize(eye - wp);
                float3 n = Unoct(g.xy);
                if (dot(n, V) < 0) n = -n;

                // darker: water fills the surface's tiny gaps, so less light scatters back out
                float3 col = src.rgb * (1 - look.y * wet * 0.7);

                // the gloss: a tight highlight from each light, sharper the glossier
                float e = exp2(lerp(4, 10, look.x));
                float3 spec = 0;
                int count = (int)_KfWLCount;
                for (int k = 0; k < 4; k++)
                {
                    if (k >= count) break;
                    float4 P = _KfWLPos[k], D = _KfWLDir[k], C = _KfWLCol[k];
                    float3 L;
                    float att = 1;
                    if (P.w > 1.5) L = -D.xyz;
                    else
                    {
                        float3 v = P.xyz - wp;
                        float d = length(v);
                        L = v / max(d, 1e-4);
                        float x = saturate(d / max(C.w, 1e-3));
                        att = (1 - x * x) * (1 - x * x) / (1 + 25 * x * x);
                        if (P.w > 0.5) att *= smoothstep(D.w, lerp(D.w, 1, 0.25), dot(-L, D.xyz));
                    }
                    float3 H = normalize(L + V);
                    float ndl = saturate(dot(n, L));
                    spec += C.rgb * att * pow(saturate(dot(n, H)), e) * (e + 8) / 200 * ndl;
                }
                // what a wet surface mirrors: the sky above it (bright up high, dark toward the ground), much more at
                // grazing angles — so rounded drips and curved skin catch a line of light whatever the lights do
                float3 R = reflect(-V, n);
                float sky = saturate(R.y * 0.5 + 0.5);
                float fres = 0.12 + 0.88 * pow(1 - saturate(dot(n, V)), 5);
                float3 env = float3(0.92, 0.95, 1.0) * pow(sky, lerp(1.5, 12, look.x)) * fres;
                col += (spec + env * 0.75) * look.x * wet;
                return float4(col, src.a);
            }
            ENDCG
        }
    }
    Fallback Off
}
