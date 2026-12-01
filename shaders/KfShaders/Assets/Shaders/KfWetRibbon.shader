// Wetness on a drip's streak (world space, wetness in the vertex colour's alpha). See KfWetCommon.cginc.
Shader "Hidden/KeyframeStudio/WetRibbon"
{
    Properties
    {
        _KfWetAmount ("", Float) = 1
        _KfWetColor ("", Color) = (1, 1, 1, 0)
        _KfWetLook ("", Vector) = (0.6, 0.35, 0, 0)
    }
    SubShader
    {
        Tags { "Queue" = "Geometry+1" }
        Cull Off ZWrite Off ZTest LEqual
        Pass
        {
            Blend DstColor Zero
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragDarken
            #pragma target 3.0
            #include "KfWetCommon.cginc"
            ENDCG
        }
        Pass
        {
            Blend SrcAlpha OneMinusSrcAlpha
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragColor
            #pragma target 3.0
            #include "KfWetCommon.cginc"
            ENDCG
        }
        Pass
        {
            Blend One One
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment fragGloss
            #pragma target 3.0
            #include "KfWetCommon.cginc"
            ENDCG
        }
    }
    Fallback Off
}
