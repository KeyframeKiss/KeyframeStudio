// Noise for the air (fog, clouds, steam) from one small tiling 3D texture (r, g, b finer and finer smooth noise, a cell
// noise), made to look like it never repeats: each finer layer is turned and scaled by an uneven amount (so the tiles
// never line up), the whole thing is bent by a slow warp first (so wisps and edges swirl instead of sitting on a grid),
// and a very large layer makes some places thick and others thin or clear.
#ifndef KF_NOISE
#define KF_NOISE

sampler3D _KfNoise;

// turns that line up with neither the texture's grid nor each other
static const float3x3 KfRotA = { 0.795473, 0.243576, 0.554881, 0.000000, 0.915663, -0.401948, -0.605988, 0.319739, 0.728385 };
static const float3x3 KfRotB = { 0.296622, -0.723394, 0.623471, 0.092387, 0.671527, 0.735198, -0.950516, -0.160475, 0.266022 };
static const float3x3 KfRotC = { 0.709458, -0.596533, 0.375257, 0.618899, 0.272676, -0.736621, 0.337095, 0.754848, 0.562646 };

float4 KfNz(float3 q) { return tex3Dlod(_KfNoise, float4(q, 0)); }

/// q bent by a slow, large noise (amount in q's own units)
float3 KfWarp(float3 q, float amount)
{
    float3 w = KfNz(mul(KfRotA, q) * 0.29 + 0.137).rgb - 0.5;
    float3 w2 = KfNz(mul(KfRotC, q) * 0.61 + 0.711).gbr - 0.5;
    return q + (w + w2 * 0.5) * amount;
}

/// smooth billowing noise 0..1 (detail: how much of the finest layers)
float KfFbm(float3 q, float detail)
{
    q = KfWarp(q, 1.1);
    float n = KfNz(q).r * 0.5;
    n += KfNz(mul(KfRotA, q) * 2.137 + 0.31).g * 0.27;
    n += KfNz(mul(KfRotB, q) * 4.613 + 0.71).b * 0.14 * (0.5 + detail);
    n += (KfNz(mul(KfRotC, q) * 9.271 + 0.53).b - 0.5) * 0.16 * detail;
    return n / (0.84 + 0.07 * detail);
}

/// puffy cloud shapes 0..1 (cell noise for the billows, warped, with rotated detail)
float KfBillow(float3 q, float detail)
{
    q = KfWarp(q, 0.8);
    float4 a = KfNz(q);
    float b = 1 - KfNz(mul(KfRotB, q) * 2.371 + 0.27).a;
    float base = a.r * 0.45 + (1 - a.a) * 0.4 + b * 0.25;
    base -= (1 - KfNz(mul(KfRotC, q) * 5.83 + 0.41).a) * 0.18 * detail;
    return saturate(base);
}

/// very large patches 0..1: where it's thicker and where it thins out or clears
float KfPatches(float3 q)
{
    float a = KfNz(mul(KfRotB, q) * 0.0731 + 0.41).r;
    float b = KfNz(mul(KfRotA, q) * 0.1873 + 0.83).g;
    return saturate((a * 0.65 + b * 0.35 - 0.5) * 1.8 + 0.5);
}

#endif
