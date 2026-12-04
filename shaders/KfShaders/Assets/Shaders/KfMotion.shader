// Motion blur: each pixel smeared along how far it moved since the last frame (Unity's motion vectors: the camera's
// move for everything, and each character's or item's own move on top), scaled to the shutter.
Shader "Hidden/KeyframeStudio/Motion"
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

            sampler2D_half _CameraMotionVectorsTexture;
            sampler2D_float _CameraDepthTexture;
            float4 _KfMotion; // x scale (shutter for this frame), y samples, z longest smear (uv), w 1 = show the motion (debug)

            fixed4 frag(v2f i) : SV_Target
            {
                // the move in the depth / motion texture's space, and the same in the picture's (flipped on some setups)
                float2 vd = tex2D(_CameraMotionVectorsTexture, i.uvDepth).xy * _KfMotion.x;
                float len = length(vd);
                if (len > _KfMotion.z) vd *= _KfMotion.z / len;
                float2 vm = vd;
            #if UNITY_UV_STARTS_AT_TOP
                if (_MainTex_TexelSize.y < 0) vm.y = -vm.y;
            #endif
                if (_KfMotion.w > 0.5) return fixed4(abs(vd) * 20, 0, 1);
                fixed4 src = tex2D(_MainTex, i.uv);
                if (len * _ScreenParams.x < 0.5) return src;
                // samples along the move, centred on the pixel; ones much nearer the camera than this pixel (a moving
                // hand over a still background) count less, so the background doesn't smear onto it
                float here = Linear01Depth(SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, i.uvDepth));
                int n = (int)_KfMotion.y;
                float3 acc = 0;
                float wsum = 0;
                for (int k = 0; k < 32; k++)
                {
                    if (k >= n) break;
                    float t = (k + 0.5) / n - 0.5;
                    float d = Linear01Depth(SAMPLE_DEPTH_TEXTURE_LOD(_CameraDepthTexture, float4(i.uvDepth + vd * t, 0, 0)));
                    float w = d < here - 0.002 ? 0.35 : 1;
                    acc += tex2Dlod(_MainTex, float4(i.uv + vm * t, 0, 0)).rgb * w;
                    wsum += w;
                }
                return fixed4(acc / max(wsum, 1e-4), src.a);
            }
            ENDCG
        }
    }
    Fallback Off
}
