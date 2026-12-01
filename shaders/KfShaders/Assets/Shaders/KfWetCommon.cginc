// Wetness, drawn during the camera's own render (after the solid things, against the real depth: whatever is in front
// hides it): three passes over each wet part — darker (multiplied), the liquid's own colour (blended in by how opaque it
// is, lit by the lights), then the gloss and the mirrored sky (added). Wetness comes per vertex (KF_WET_BUFFER: a buffer
// by vertex number; else the vertex colour's alpha, for drip streaks).
#ifndef KF_WET_COMMON
#define KF_WET_COMMON
#include "UnityCG.cginc"

#ifdef KF_WET_BUFFER
StructuredBuffer<float> _KfWet;
#endif
float _KfWetAmount;
float4 _KfWetColor;   // rgb the liquid's colour, a how opaque (0 clear like water … 1 thick like paint)
float4 _KfWetLook;    // x gloss, y darken
float4 _KfWLPos[4];   // xyz position, w type (0 point, 1 spot, 2 directional)
float4 _KfWLDir[4];   // xyz direction it shines, w cos of the cone's edge
float4 _KfWLCol[4];   // rgb colour × intensity, w range
float _KfWLCount;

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
    float3 wp : TEXCOORD1;
    float wet : TEXCOORD2;
    float shade : TEXCOORD3; // a drip's soft shadow on the surface around it (only darkens)
};

#ifdef KF_WET_BUFFER
v2f vert(appdata v, uint id : SV_VertexID)
#else
v2f vert(appdata v)
#endif
{
    v2f o;
    o.n = UnityObjectToWorldNormal(v.normal);
    o.wp = mul(unity_ObjectToWorld, v.vertex).xyz;
#ifdef KF_WET_BUFFER
    o.pos = UnityObjectToClipPos(v.vertex);
#else
    // a drip lies on a curved surface: drawn a few millimetres nearer along the line of sight (the same place on
    // screen), so the surface under it never cuts it, while anything really in front still hides it
    float3 toEye = _WorldSpaceCameraPos - o.wp;
    o.pos = mul(UNITY_MATRIX_VP, float4(o.wp + normalize(toEye) * min(0.004, length(toEye) * 0.002), 1));
#endif
#ifdef KF_WET_BUFFER
    o.wet = _KfWet[id] * _KfWetAmount;
    o.shade = 0;
#else
    o.wet = v.color.a * _KfWetAmount;
    o.shade = 1 - v.color.r;
#endif
    return o;
}

// the light from each of the lights, at a point facing n (wrap: a little light past the edge, like skin)
float3 Lit(float3 n, float3 wp, out float3 spec, float3 V, float e)
{
    // lit about as brightly as the anime shading around it: mostly even, a little shaped by the lights
    float3 sum = 0.72;
    spec = 0;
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
        float ndl = dot(n, L);
        sum += C.rgb * att * saturate((ndl + 0.3) / 1.3) * 0.45;
        float3 H = normalize(L + V);
        spec += C.rgb * att * pow(saturate(dot(n, H)), e) * (e + 8) / 200 * saturate(ndl);
    }
    return sum;
}

void Surface(v2f i, fixed facing, out float3 n, out float3 V)
{
    V = normalize(_WorldSpaceCameraPos - i.wp);
    n = normalize(i.n) * (facing > 0 ? 1 : -1);
    if (dot(n, V) < 0) n = -n;
}

// pass 0: darker, where the liquid is clear (multiplied into the picture)
float4 fragDarken(v2f i, fixed facing : VFACE) : SV_Target
{
    float wet = saturate(i.wet);
    if (wet < 0.004) discard;
    if (i.shade > 0.5) { float s = 1 - 0.18 * wet; return float4(s, s, s, 1); }
    float f = 1 - _KfWetLook.y * wet * 0.7 * (1 - _KfWetColor.a);
    return float4(f, f, f, 1);
}

// pass 1: the liquid's own colour, lit, as opaque as it is (blended over the picture)
float4 fragColor(v2f i, fixed facing : VFACE) : SV_Target
{
    float wet = saturate(i.wet);
    float a = wet * _KfWetColor.a;
    if (a < 0.004 || i.shade > 0.5) discard;
    float3 n, V;
    Surface(i, facing, n, V);
    float3 spec;
    float3 light = Lit(n, i.wp, spec, V, 16);
    return float4(_KfWetColor.rgb * light, a);
}

// pass 2: the gloss — a tight highlight from each light, and the sky mirrored, more at grazing angles (added)
float4 fragGloss(v2f i, fixed facing : VFACE) : SV_Target
{
    float wet = saturate(i.wet);
    if (wet < 0.004 || i.shade > 0.5) discard;
    float3 n, V;
    Surface(i, facing, n, V);
    float gloss = _KfWetLook.x;
    float e = exp2(lerp(4, 10, gloss));
    float3 spec;
    Lit(n, i.wp, spec, V, e);
    float3 R = reflect(-V, n);
    float sky = saturate(R.y * 0.5 + 0.5);
    float fres = 0.12 + 0.88 * pow(1 - saturate(dot(n, V)), 5);
    float3 env = float3(0.92, 0.95, 1.0) * pow(sky, lerp(1.5, 12, gloss)) * fres;
    return float4((spec + env * 0.75) * gloss * wet, 1);
}
#endif
