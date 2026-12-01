// Wetness on a painted part (wetness from a texture with a square per triangle). See KfWetCommon.cginc.
Shader "Hidden/KeyframeStudio/WetSurface"
{
    Properties
    {
        _KfWetAmount ("", Float) = 1
        _KfWetColor ("", Color) = (1, 1, 1, 0)
        _KfWetLook ("", Vector) = (0.6, 0.35, 0, 0)
        _KfWetTex ("", 2D) = "black" {}
        _KfWetTint ("", Color) = (0.3, 0.75, 1, 0.45)
    }
    SubShader
    {
        Tags { "Queue" = "Geometry+1" }
        Cull Off ZWrite Off ZTest LEqual Offset 0, -2
        Pass
        {
            Blend DstColor Zero
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragDarken
            #pragma target 4.5
            #define KF_WET_TEX
            #include "KfWetCommon.cginc"
            ENDCG
        }
        Pass
        {
            Blend SrcAlpha OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragColor
            #pragma target 4.5
            #define KF_WET_TEX
            #include "KfWetCommon.cginc"
            ENDCG
        }
        Pass
        {
            Blend One One
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragGloss
            #pragma target 4.5
            #define KF_WET_TEX
            #include "KfWetCommon.cginc"
            ENDCG
        }
        Pass
        {
            Blend SrcAlpha OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragTint
            #pragma target 4.5
            #define KF_WET_TEX
            #include "KfWetCommon.cginc"
            ENDCG
        }
    }
    Fallback Off
}
