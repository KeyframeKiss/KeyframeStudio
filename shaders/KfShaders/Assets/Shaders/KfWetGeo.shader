// Wetness, step 1 (drawn for each wet part): pass 0 the surface direction (octahedral, world), distance from the camera
// and how wet (each point's wetness from a buffer, by its vertex number, times the character's amount); pass 1 how the
// wet look is set for that character (gloss, darken). The picture step reads both.
Shader "Hidden/KeyframeStudio/WetGeo"
{
    Properties
    {
        _KfWetAmount ("", Float) = 1
        _KfWetLook ("", Vector) = (0.8, 0.35, 0, 0)
    }
    SubShader
    {
        Tags { "RenderType" = "Opaque" }
        Cull Off
        CGINCLUDE
        #include "UnityCG.cginc"
        StructuredBuffer<float> _KfWet;
        float _KfWetAmount;
        float4 _KfWetLook; // x gloss, y darken

        struct v2f
        {
            float4 pos : SV_POSITION;
            float3 n : TEXCOORD0;
            float depth : TEXCOORD1;
            float wet : TEXCOORD2;
        };

        v2f vert(appdata_base v, uint id : SV_VertexID)
        {
            v2f o;
            o.pos = UnityObjectToClipPos(v.vertex);
            o.n = UnityObjectToWorldNormal(v.normal);
            o.depth = -UnityObjectToViewPos(v.vertex).z;
            o.wet = _KfWet[id] * _KfWetAmount;
            return o;
        }

        float2 Oct(float3 n)
        {
            n /= abs(n.x) + abs(n.y) + abs(n.z);
            float2 p = n.z >= 0 ? n.xy : (1 - abs(n.yx)) * (n.xy >= 0 ? 1 : -1);
            return p * 0.5 + 0.5;
        }
        ENDCG
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 4.5
            float4 frag(v2f i, fixed facing : VFACE) : SV_Target
            {
                float3 n = normalize(i.n) * (facing > 0 ? 1 : -1); // two-sided cloth faces the camera too
                return float4(Oct(n), i.depth, saturate(i.wet));
            }
            ENDCG
        }
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 4.5
            float4 frag(v2f i) : SV_Target
            {
                return float4(saturate(_KfWetLook.x), saturate(_KfWetLook.y), 0, 1);
            }
            ENDCG
        }
    }
    Fallback Off
}
