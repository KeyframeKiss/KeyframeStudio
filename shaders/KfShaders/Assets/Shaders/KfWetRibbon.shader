// Wetness, step 1 for drips: a drip's streak mesh (world space, wetness in its vertex colour's alpha), written into the
// same two pictures as wet parts — pass 0 surface direction (octahedral), distance and wetness, pass 1 gloss and darken.
Shader "Hidden/KeyframeStudio/WetRibbon"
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
        float _KfWetAmount;
        float4 _KfWetLook;

        struct appdata
        {
            float4 vertex : POSITION;
            float3 normal : NORMAL;
            float4 color : COLOR;
        };
        struct v2f
        {
            float4 pos : SV_POSITION;
            float3 n : TEXCOORD0;
            float depth : TEXCOORD1;
            float wet : TEXCOORD2;
        };

        v2f vert(appdata v)
        {
            v2f o;
            o.pos = UnityObjectToClipPos(v.vertex);
            o.n = UnityObjectToWorldNormal(v.normal);
            o.depth = -UnityObjectToViewPos(v.vertex).z;
            o.wet = v.color.a * _KfWetAmount;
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
            #pragma target 3.0
            float4 frag(v2f i, fixed facing : VFACE) : SV_Target
            {
                if (i.wet < 0.004) discard;
                float3 n = normalize(i.n) * (facing > 0 ? 1 : -1);
                return float4(Oct(n), i.depth, saturate(i.wet));
            }
            ENDCG
        }
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            float4 frag(v2f i) : SV_Target
            {
                if (i.wet < 0.004) discard;
                return float4(saturate(_KfWetLook.x), saturate(_KfWetLook.y), 0, 1);
            }
            ENDCG
        }
    }
    Fallback Off
}
