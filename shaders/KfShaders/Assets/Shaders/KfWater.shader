// Under water: everything seen through water. Things fade into the water's colour with distance, reds first (water
// takes red light soonest, then green: deep water is blue-green); deeper below the surface is darker; the picture
// wobbles a little as the water moves; and shafts of light come down from the surface. Uses the camera's depth texture.
Shader "Hidden/KeyframeStudio/Water"
{
    Properties
    {
        _MainTex ("", 2D) = "white" {}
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
            #include "KfNoise.cginc"

            sampler2D_float _CameraDepthTexture;
            float4x4 _KfInvProj;      // camera.projectionMatrix.inverse
            float4x4 _KfCamToWorld;   // camera.cameraToWorldMatrix
            float4 _KfWaterColor;     // rgb the water's colour, a how bright the water itself is
            float4 _KfWater;          // x clearness (metres until things are mostly gone), y wobble, z light shafts, w time (s)
            float4 _KfWater2;         // x surface height (world y), y darker with depth (per metre), z shaft size, w sky distance
            float4 _KfSunDir;         // xyz the way the light travels down through the water, w colour cast (0..1)

            // the light shafts at a point: bright bands along the light's way, moving slowly
            float Shafts(float3 p, float t)
            {
                float3 l = _KfSunDir.xyz;
                float3 u = normalize(cross(l, abs(l.y) < 0.95 ? float3(0, 1, 0) : float3(1, 0, 0)));
                float3 v = cross(l, u);
                float2 q = float2(dot(p, u), dot(p, v)) / max(0.1, _KfWater2.z);
                float a = KfNz(float3(q * 0.21, t * 0.025)).r;
                float b = KfNz(float3(q * 0.53 + 3.7, t * 0.04)).g;
                return pow(saturate((a * 0.65 + b * 0.35) * 2.3 - 1.05), 1.5);
            }

            fixed4 frag(v2f i) : SV_Target
            {
                float t = _KfWater.w;
                float2 ud = i.uvDepth;
                // the water moving: the picture wobbles a little (the depth texture may be the other way up)
                float2 off = 0;
                if (_KfWater.y > 0)
                {
                    float3 q = float3(ud * float2(2.7, 1.9), t * 0.21);
                    off = (float2(KfNz(q).r, KfNz(q + float3(0.37, 0.61, 0.13)).g) - 0.5) * _KfWater.y * 0.014;
                }
                float flip = 1;
            #if UNITY_UV_STARTS_AT_TOP
                if (_MainTex_TexelSize.y < 0) flip = -1;
            #endif
                float2 uv = i.uv + off * float2(1, flip);
                ud += off;
                fixed4 src = tex2D(_MainTex, uv);
                float raw = SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, ud);
                bool sky = Linear01Depth(raw) > 0.9999;

                float4 farView = mul(_KfInvProj, float4(ud * 2 - 1, 1, 1));
                float3 farV = farView.xyz / farView.w;
                float3 ray1 = farV / max(1e-5, -farV.z);
                float3 viewPos = ray1 * (sky ? _KfWater2.w : LinearEyeDepth(raw));
                float3 camPos = mul(_KfCamToWorld, float4(0, 0, 0, 1)).xyz;
                float3 worldPos = mul(_KfCamToWorld, float4(viewPos, 1)).xyz;
                float dist = length(viewPos);
                float3 dir = (worldPos - camPos) / max(1e-4, dist);

                // the water's own colour: lighter looking up towards the surface, darker looking down, and darker the
                // deeper the camera is
                float surf = _KfWater2.x;
                float camDeep = max(0, surf - camPos.y);
                float3 water = _KfWaterColor.rgb * _KfWaterColor.a * lerp(0.3, 1.45, saturate(dir.y * 0.6 + 0.5)) * exp(-_KfWater2.y * camDeep);

                // how much of each colour gets through: red goes first (how much less depends on the water's own colour)
                float clear = max(0.2, _KfWater.x);
                float3 absorb = lerp(float3(2.4, 2.4, 2.4), float3(0.5, 0.5, 0.5), saturate(_KfWaterColor.rgb)) / clear;
                float3 through = sky ? float3(0, 0, 0) : exp(-dist * absorb);
                // the thing itself is darker the deeper it is, and lit by light that's already the water's colour (the
                // cast: how much of the scene's own light colour is left)
                float deep = sky ? 0 : max(0, surf - worldPos.y);
                float3 wc = max(_KfWaterColor.rgb, 1e-3);
                float3 cast = lerp(float3(1, 1, 1), wc / max(wc.r, max(wc.g, wc.b)), saturate(_KfSunDir.w));
                float3 col = src.rgb * cast * through * exp(-_KfWater2.y * deep) + water * (1 - through);

                // light shafts down from the surface, gathered along the view up to what's seen (a few metres)
                if (_KfWater.z > 0)
                {
                    const int N = 10;
                    float reach = min(dist, 14);
                    float stepLen = reach / N;
                    float acc = 0;
                    for (int k = 0; k < N; k++)
                    {
                        float s = (k + 0.5) * stepLen;
                        float3 p = camPos + dir * s;
                        float below = max(0, surf - p.y);
                        acc += Shafts(p, t) * exp(-below * 0.12) * exp(-s * 0.35 / clear) * stepLen;
                    }
                    col += lerp(_KfWaterColor.rgb, float3(1, 1, 1), 0.55) * acc * _KfWater.z * 0.9;
                }
                return fixed4(col, src.a);
            }
            ENDCG
        }
    }
    Fallback Off
}
