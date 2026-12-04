// How the ground fog has been disturbed, on a square of ground around what the view looks at: rg how far the air has
// been pushed (m, swirls included), b how much it's been cleared (0..1). Each frame it drifts along its own push,
// settles back (over the wake time), and characters' feet, legs, hips and hands moving through it push and clear it.
Shader "Hidden/KeyframeStudio/React"
{
    Properties
    {
        _MainTex ("", 2D) = "black" {}
    }
    SubShader
    {
        ZTest Always Cull Off ZWrite Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 4.0
            #pragma exclude_renderers d3d9 d3d11_9x gles
            #include "KfCommon.cginc"

            float4 _KfRField;     // x corner x, y corner z, z size (m), w seconds since the last step
            float4 _KfRShift;     // xy how far the square moved (in its own uv)
            float4 _KfRSettle;    // x wake (seconds to fill back), y strength
            float4 _KfPush[16];   // xz where (m), y radius (m), w how deep in the fog (0..1)
            float4 _KfPushV[16];  // xz its move (m/s)
            float _KfPushN;

            float4 frag(v2f i) : SV_Target
            {
                float dt = _KfRField.w;
                float2 uv = i.uv + _KfRShift.xy;
                float4 prev = (all(uv > 0) && all(uv < 1)) ? tex2D(_MainTex, uv) : 0;
                // drift along its own push (a few metres a second at most), then settle back
                float2 back = uv - prev.rg / _KfRField.z * dt * 0.6;
                float4 cur = (all(back > 0) && all(back < 1)) ? tex2D(_MainTex, back) : prev;
                float keep = exp(-dt / max(0.1, _KfRSettle.x));
                cur.rg *= keep;
                cur.b *= keep;
                // the bodies moving through it
                float2 w = _KfRField.xy + i.uv * _KfRField.z;
                int n = (int)_KfPushN;
                [loop] for (int k = 0; k < n; k++)
                {
                    float2 d = w - _KfPush[k].xz;
                    float r = _KfPush[k].y;
                    float f = exp(-dot(d, d) / (r * r)) * _KfPush[k].w;
                    if (f < 1e-3) continue;
                    float2 v = _KfPushV[k].xz;
                    float sp = length(v);
                    // pushed along the move, and curled around the body (a swirl on each side)
                    float2 side = float2(-d.y, d.x) / max(r, 1e-3);
                    float turn = sign(d.x * v.y - d.y * v.x);
                    cur.rg += (v * 0.9 + side * turn * sp * 0.7) * f * dt * _KfRSettle.y;
                    // cleared where it stands, more so where it moves fast
                    cur.b = max(cur.b, saturate(f * (0.35 + sp * 0.6)) * _KfRSettle.y);
                }
                cur.rg = clamp(cur.rg, -3, 3);
                cur.b = saturate(cur.b);
                return float4(cur.rgb, 1);
            }
            ENDCG
        }
    }
    Fallback Off
}
