// For shadows in the fog: every object drawn from a light's point of view as its distance along the light's view
// (0 near … 1 far). Used as a replacement shader by the light's own camera.
Shader "Hidden/KeyframeStudio/ShadowDepth"
{
    SubShader
    {
        Pass
        {
            Cull Off
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #include "UnityCG.cginc"

            float4 _KfSFwdNow;   // xyz the light camera's forward, w -dot(forward, its position)
            float _KfSScaleNow;  // 1 / far

            struct v2f { float4 pos : SV_POSITION; float3 world : TEXCOORD0; };

            v2f vert(appdata_base v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.world = mul(unity_ObjectToWorld, v.vertex).xyz;
                return o;
            }

            float4 frag(v2f i) : SV_Target
            {
                float d = (dot(_KfSFwdNow.xyz, i.world) + _KfSFwdNow.w) * _KfSScaleNow;
                return float4(d, d, d, 1);
            }
            ENDCG
        }
    }
    Fallback Off
}
