// Wetness, drawn during the camera's own render (after the solid things, against the real depth: whatever is in front
// hides it): three passes over each wet part — darker (multiplied), the liquid's own colour (blended in by how opaque it
// is, lit by the lights), then the gloss and the mirrored sky (added); while it's being painted, a tint. Painted wetness
// (KF_WET_TEX) comes from a texture with a small square per triangle: which triangle is being drawn, and where on it the
// point is (from the part's points at rest), give the place in it. Drip streaks have it in the vertex colour's alpha.
#ifndef KF_WET_COMMON
#define KF_WET_COMMON
#include "UnityCG.cginc"

#ifdef KF_WET_TEX
sampler2D _KfWetTex;
float4 _KfWetTexSize;            // xy 1 / its size, z this sub-mesh's first triangle
StructuredBuffer<float3> _KfRest; // each point at rest
StructuredBuffer<float4> _KfTri;  // per triangle: two rows giving where on it a point at rest is, then its square (x, y, size)
float4 _KfWetTint;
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
    float3 rest : TEXCOORD4; // painted: the point at rest
    float across : TEXCOORD5; // a drip: how far from its middle to its edge (0..1)
};

#ifdef KF_WET_TEX
v2f vert(appdata v, uint id : SV_VertexID)
#else
v2f vert(appdata v)
#endif
{
    v2f o;
    o.n = UnityObjectToWorldNormal(v.normal);
    o.wp = mul(unity_ObjectToWorld, v.vertex).xyz;
#ifdef KF_WET_TEX
    o.pos = UnityObjectToClipPos(v.vertex);
    o.rest = _KfRest[id];
    o.wet = _KfWetAmount;
    o.shade = 0;
    o.across = 0;
#else
    // a drip lies on a curved surface: drawn a few millimetres nearer along the line of sight (the same place on
    // screen), so the surface under it never cuts it, while anything really in front still hides it
    float3 toEye = _WorldSpaceCameraPos - o.wp;
    o.pos = mul(UNITY_MATRIX_VP, float4(o.wp + normalize(toEye) * min(0.004, length(toEye) * 0.002), 1));
    o.rest = 0;
    o.wet = v.color.a * _KfWetAmount;
    o.shade = 1 - v.color.r;
    o.across = v.color.b;
#endif
    return o;
}

#ifdef KF_WET_TEX
// as painted (0..1): the triangle's square, at where on the triangle this is
float WetRaw(v2f i, uint pid)
{
    uint t = ((uint)_KfWetTexSize.z + pid) * 3;
    float4 r0 = _KfTri[t], r1 = _KfTri[t + 1], c = _KfTri[t + 2];
    float u = saturate(dot(r0.xyz, i.rest) + r0.w), v = saturate(dot(r1.xyz, i.rest) + r1.w);
    float2 tc = (c.xy + 0.5 + float2(u, v) * (c.z - 1)) * _KfWetTexSize.xy;
    return tex2Dlod(_KfWetTex, float4(tc, 0, 0)).a;
}
#define KF_FRAG_ARGS v2f i, uint pid : SV_PrimitiveID, fixed facing : VFACE
#define KF_WET saturate(smoothstep(0, 1, WetRaw(i, pid)) * i.wet)
#else
#define KF_FRAG_ARGS v2f i, fixed facing : VFACE
#define KF_WET saturate(i.wet)
#endif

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

// a drip, across: how much liquid there is (thick in the middle, thin at the edges) — for painted wetness, all of it
float Thick(v2f i)
{
#ifdef KF_WET_TEX
    return 1;
#else
    return saturate(1 - i.across * i.across * 0.92);
#endif
}

// pass 0: darker, where the liquid is clear (multiplied into the picture). A clear drip is like a little lens: see-through
// in the middle, a thin darker line along its edges where it bends the light
float4 fragDarken(KF_FRAG_ARGS) : SV_Target
{
    float wet = KF_WET;
    if (wet < 0.004) discard;
    if (i.shade > 0.5) { float s = 1 - 0.18 * wet; return float4(s, s, s, 1); }
    float clear = 1 - _KfWetColor.a;
#ifdef KF_WET_TEX
    float profile = 1;
#else
    float rim = smoothstep(0.45, 0.85, i.across) * (1 - smoothstep(0.88, 1.0, i.across));
    float profile = lerp(Thick(i), 0.3 + 1.1 * rim, clear);
#endif
    float f = 1 - _KfWetLook.y * wet * 0.7 * clear * profile;
    return float4(f, f, f, 1);
}

// pass 1: the liquid's own colour, lit, as opaque as it is (blended over the picture)
float4 fragColor(KF_FRAG_ARGS) : SV_Target
{
    float wet = KF_WET;
    float a = wet * _KfWetColor.a * Thick(i);
    if (a < 0.004 || i.shade > 0.5) discard;
    float3 n, V;
    Surface(i, facing, n, V);
    float3 spec;
    float3 light = Lit(n, i.wp, spec, V, 16);
    return float4(_KfWetColor.rgb * light, a);
}

// pass 2: the gloss — a tight highlight from each light, and the sky mirrored, more at grazing angles (added)
float4 fragGloss(KF_FRAG_ARGS) : SV_Target
{
    float wet = KF_WET;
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
    float3 add = (spec + env * 0.75) * gloss * wet;
#ifndef KF_WET_TEX
    add *= 1 - smoothstep(0.8, 1.0, i.across); // a drip's very edge lies on the skin: no sky mirrored there
#endif
#ifndef KF_WET_TEX
    // a drip, rounded: the crisp window-light streak along its upper side, as in photos and anime alike (from the view, so
    // it's there whatever lights the scene), and light gathered on the far side inside a clear one
    float3 nv = normalize(mul((float3x3)UNITY_MATRIX_V, n));
    float hl = smoothstep(0.84, 0.95, dot(nv, normalize(float3(-0.35, 0.6, 0.72))));
    float glow = smoothstep(0.80, 0.95, dot(nv, normalize(float3(0.3, -0.55, 0.78)))) * (1 - _KfWetColor.a);
    add += (float3(1, 1, 1) * hl * lerp(0.85, 0.55, _KfWetColor.a) + float3(1, 0.98, 0.94) * glow * 0.22) * gloss * wet;
#endif
    return float4(add, 1);
}

#ifdef KF_WET_TEX
// pass 3, while it's being painted: the wet areas tinted (blended over the picture)
float4 fragTint(KF_FRAG_ARGS) : SV_Target
{
    float a = smoothstep(0, 1, WetRaw(i, pid)) * _KfWetTint.a;
    if (a < 0.004) discard;
    return float4(_KfWetTint.rgb, a);
}
#endif
#endif
