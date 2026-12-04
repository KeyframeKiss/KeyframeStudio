// Smoke and steam puffs (Unity particles): soft, see-through, in the colour that was picked — the scene only tints it
// a little (its ambient light and the strongest light near the plume) and makes it glow looking towards that light —
// fading where they meet a surface instead of cutting into it.
Shader "Hidden/KeyframeStudio/Smoke"
{
    Properties
    {
        _MainTex ("", 2D) = "white" {}
        _KfSmokeAmb ("", Color) = (1, 1, 1, 0)
        _KfSmokeKey ("", Color) = (1, 1, 1, 0)
        _KfSmokeKeyDir ("", Vector) = (0, 1, 0, 0)
        _KfSmokeGlow ("", Float) = 0.4
        _KfSmokeSoft ("", Float) = 0.15
    }
    SubShader
    {
        Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" }
        Blend SrcAlpha OneMinusSrcAlpha
        ZWrite Off
        Cull Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #include "UnityCG.cginc"

            sampler2D _MainTex;
            sampler2D_float _CameraDepthTexture;
            float4 _KfSmokeAmb;    // rgb the ambient light's hue, a how much it tints
            float4 _KfSmokeKey;    // rgb the key light's hue, a how much it tints
            float4 _KfSmokeKeyDir;
            float _KfSmokeSoft, _KfSmokeGlow;

            struct appdata { float4 vertex : POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; };
            struct v2f { float4 pos : SV_POSITION; float4 color : COLOR; float2 uv : TEXCOORD0; float4 screen : TEXCOORD1; float3 view : TEXCOORD2; };

            v2f vert(appdata v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.color = v.color;
                o.uv = v.uv;
                o.screen = ComputeScreenPos(o.pos);
                COMPUTE_EYEDEPTH(o.screen.z);
                o.view = normalize(WorldSpaceViewDir(v.vertex));
                return o;
            }

            fixed4 frag(v2f i) : SV_Target
            {
                fixed4 t = tex2D(_MainTex, i.uv);
                float a = t.a * i.color.a;
                // softer where it meets a surface
                float scene = LinearEyeDepth(SAMPLE_DEPTH_TEXTURE_PROJ(_CameraDepthTexture, UNITY_PROJ_COORD(i.screen)));
                a *= saturate((scene - i.screen.z) / max(0.01, _KfSmokeSoft));
                // its own colour, softly shaded (a little lighter on top)
                float3 c = i.color.rgb * (0.86 + 0.14 * t.r);
                // tinted a little by the scene's light
                c *= lerp(1, _KfSmokeAmb.rgb, _KfSmokeAmb.a) * lerp(1, _KfSmokeKey.rgb, _KfSmokeKey.a);
                // glowing where the key light shines through it towards the camera
                float through = pow(saturate(dot(-i.view, _KfSmokeKeyDir.xyz)), 4);
                c += _KfSmokeKey.rgb * through * _KfSmokeGlow * (0.5 + 0.5 * i.color.rgb);
                return fixed4(c, a);
            }
            ENDCG
        }
    }
    Fallback Off
}
