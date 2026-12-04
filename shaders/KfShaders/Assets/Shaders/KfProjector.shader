// Upgrade NOTE: replaced '_Projector' with 'unity_Projector'
// Upgrade NOTE: replaced '_ProjectorClip' with 'unity_ProjectorClip'

// Projected light / shadow shapes (Unity Projector). Shapes are drawn in the shader, so no textures are needed.
// Blend mode is set from script: add (light), multiply (shadow / tint), alpha (paint).
Shader "Hidden/KeyframeStudio/Projector"
{
    Properties
    {
        _KfColor ("Colour", Color) = (1, 1, 1, 1)
        _KfShape ("Shape", Float) = 0
        _KfSoft ("Softness", Float) = 0.3
        _KfFalloff ("Distance falloff", Float) = 0.5
        _KfCount ("Count", Float) = 6
        _KfSpin ("Rotation", Float) = 0
        _KfMul ("Multiply mode", Float) = 0
        _KfTime ("", Float) = 0
        _KfSpeed ("", Float) = 1
        _KfCurve ("", Float) = 0.5
        _KfFit ("", Float) = 1
        _KfColor2 ("", Color) = (0.4, 0.6, 1, 1)
        _KfFill ("", Float) = 0
        _KfFillStyle ("", Float) = 0
        _KfFillAngle ("", Float) = 0
        _KfHueSpeed ("", Float) = 0
        _KfStopCount ("", Float) = 2
        _KfPaint ("", Float) = 0
        _KfCenter ("", Vector) = (0, 0, 0, 0)
        _SrcBlend ("", Float) = 1
        _DstBlend ("", Float) = 1
        _KfStencil ("", Float) = 128
    }
    SubShader
    {
        Tags { "Queue" = "Transparent" }
        Pass
        {
            ZWrite Off
            ColorMask RGB
            Blend [_SrcBlend] [_DstBlend]
            Offset -1, -1
            // once per pixel: a character's parts are layered (face, its decals, eyelines, brows, see-through tears),
            // and each layer would take the shadow or light again; this projector's own stencil bit stops that
            Stencil
            {
                Ref [_KfStencil]
                ReadMask [_KfStencil]
                WriteMask [_KfStencil]
                Comp NotEqual
                Pass Replace
            }

            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #include "UnityCG.cginc"

            float4x4 unity_Projector;
            float4x4 unity_ProjectorClip;
            float4 _KfColor;
            float _KfShape, _KfSoft, _KfFalloff, _KfCount, _KfSpin, _KfMul;
            float _KfTime, _KfSpeed; // the air's clock (the timeline's time) and how fast moving shapes move
            float _KfX2;             // caustics as light: drawn as 0.5 = unchanged, darker between the lines, brighter on them
            float _KfCurve;          // caustics: 0 = straight lines between the cells … 1 = curling, wavy lines
            float _KfFit;            // how much wider the beam is than the shape (room for a soft edge to fade out in)
            float4 _KfColor2;        // a gradient's second colour
            float _KfFill;           // 0 one colour, 1 a gradient (colour → second colour), 2 a rainbow
            float _KfFillStyle;      // 0 across (at an angle), 1 out from the middle, 2 around the centre
            float _KfFillAngle;      // across: its direction (radians)
            float _KfHueSpeed;       // a rainbow cycling (turns a second, by the air's clock)

            float3 Hue(float h)
            {
                float3 k = frac(h + float3(0, 2.0 / 3, 1.0 / 3)) * 6 - 3;
                return saturate(abs(k) - 1); // r, g, b of a fully saturated hue (0 red … 1/3 green … 2/3 blue)
            }

            float4 _KfStops[6];      // a gradient's colours: rgb, and where it is along the gradient (0..1) in w, in order
            float _KfStopCount;      // how many of them (2..6)
            float _KfPaint;          // paint mode: blended by alpha
            float4 _KfCenter;        // xy: where the gradient or rainbow is centred (-1..1 of the shape; +y up)

            // the gradient's colour at t (0..1) between its stops
            float3 Ramp(float t)
            {
                t = saturate(t);
                float n = _KfStopCount;
                float3 c = _KfStops[0].rgb;
                [unroll] for (int i = 1; i < 6; i++)
                {
                    if (i < n && t > _KfStops[i - 1].w)
                    {
                        float4 a = _KfStops[i - 1], b = _KfStops[i];
                        c = lerp(a.rgb, b.rgb, saturate((t - a.w) / max(1e-4, b.w - a.w)));
                    }
                }
                return c;
            }

            // the colour at p (the shape's own space, about -0.9..0.9): one colour, a gradient or a rainbow
            float3 Fill(float2 p)
            {
                if (_KfFill < 0.5) return _KfColor.rgb;
                float2 q = p - _KfCenter.xy * 0.9;
                float t;
                if (_KfFillStyle < 0.5) t = dot(q, float2(cos(_KfFillAngle), sin(_KfFillAngle))) / 1.8 + 0.5;
                else if (_KfFillStyle < 1.5) t = length(q) / 0.95;
                else t = atan2(q.y, q.x) / 6.2831853 + 0.5;
                if (_KfFill < 1.5) return Ramp(t);
                return Hue(t + _KfTime * _KfHueSpeed);
            }
            float4 _KfProjDir; // the projector's forward, world space (set from script)
            float _KfDebug;    // 0 off; 1 solid; 2 uv; 3 distance; 4 facing

            struct v2f
            {
                float4 uvShadow : TEXCOORD0;
                float4 uvFalloff : TEXCOORD1;
                float3 normalDot : TEXCOORD2;
                float4 pos : SV_POSITION;
            };

            v2f vert(float4 vertex : POSITION, float3 normal : NORMAL)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(vertex);
                o.uvShadow = mul(unity_Projector, vertex);
                o.uvFalloff = mul(unity_ProjectorClip, vertex);
                // facing the projector (no light on the back side)
                float3 n = UnityObjectToWorldNormal(normal);
                o.normalDot = float3(dot(n, -_KfProjDir.xyz), 0, 0);
                return o;
            }

            float Hash(float2 p) { return frac(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
            float Noise(float2 p)
            {
                float2 i = floor(p), f = frac(p);
                f = f * f * (3 - 2 * f);
                return lerp(lerp(Hash(i), Hash(i + float2(1, 0)), f.x), lerp(Hash(i + float2(0, 1)), Hash(i + 1), f.x), f.y);
            }

            // a heart's true distance (tip at the origin, lobes up to y ≈ 1.05, 1.1 wide): a circle on each lobe joined
            // to straight sides that meet in the point
            float Heart(float2 q)
            {
                q.x = abs(q.x);
                if (q.y + q.x > 1.0) return length(q - float2(0.25, 0.75)) - 0.35355339;
                float2 a = q - float2(0, 1), b = q - 0.5 * max(q.x + q.y, 0);
                return sqrt(min(dot(a, a), dot(b, b))) * sign(q.x - q.y);
            }

            // a star's true distance: n points reaching r, the dents between them set by m (2 sharp … n a polygon)
            float Star(float2 p, float r, float n, float m)
            {
                float an = 3.14159265 / n, en = 3.14159265 / m;
                float2 acs = float2(cos(an), sin(an)), ecs = float2(cos(en), sin(en));
                float b = atan2(p.x, p.y);                                    // a point straight up
                b = b - 2 * an * floor(b / (2 * an)) - an;                    // into one point's wedge
                p = length(p) * float2(cos(b), abs(sin(b)));
                p -= r * acs;
                p += ecs * clamp(-dot(p, ecs), 0, r * acs.y / ecs.y);
                return length(p) * sign(p.x);
            }

            // signed distance of each shape around the centre (p in -1..1), negative inside
            float Shape(float2 p)
            {
                int s = (int)round(_KfShape);
                float r = length(p);
                if (s == 0) return r - 0.85;                                  // soft circle
                if (s == 1) return abs(r - 0.6) - 0.18;                       // ring
                if (s == 2)                                                    // heart, point down, filling the circle
                {
                    const float k = 1.55;                                     // the heart's units to the projector's
                    float2 q = p / k + float2(0, 0.5);
                    return Heart(q) * k;
                }
                if (s == 3)                                                    // star: Points points, classic dents
                {
                    float n = clamp(round(_KfCount), 3, 24);
                    return Star(p, 0.88, n, 2 + (n - 2) * 0.22);
                }
                if (s == 4)                                                    // blinds
                {
                    float n = max(2, _KfCount);
                    float band = abs(frac(p.y * n * 0.5) - 0.5) * 2;          // 0 in the gap … 1 on the slat
                    return max(band - 0.55, r - 1.0);
                }
                if (s == 5)                                                    // window panes
                {
                    float n = max(1, round(_KfCount / 3));
                    float2 g = abs(frac((p * 0.5 + 0.5) * (n + 1)) - 0.5);
                    float frame = 0.5 - max(g.x, g.y);                        // small near the frame bars
                    return max(0.11 - frame, max(abs(p.x), abs(p.y)) - 0.86);
                }
                if (s == 6)                                                    // leaf dapple
                {
                    float n = Noise(p * (2 + _KfCount * 0.5)) * 0.65 + Noise(p * (5 + _KfCount)) * 0.35;
                    return max(0.52 - n, r - 1.0);
                }
                return r - 0.85;
            }

            float2 Hash2(float2 p)
            {
                return frac(sin(float2(dot(p, float2(127.1, 311.7)), dot(p, float2(269.5, 183.3)))) * 43758.5453);
            }

            // light through moving water: the bright web where the surface's ripples bring light together. Two layers of
            // cells whose centres drift; the light is on the borders between neighbouring cells, thinner with Softness low
            float Caustics(float2 p)
            {
                float t = _KfTime * max(0, _KfSpeed);
                float2 q = p * (1.2 + max(1, _KfCount) * 0.45);
                float width = lerp(0.05, 0.3, saturate(_KfSoft));
                float c = 0;
                float bend = saturate(_KfCurve);
                for (int layer = 0; layer < 2; layer++)
                {
                    // bent by a slow, drifting noise first: the cells' straight borders become wavy lines
                    float2 qb = q;
                    if (bend > 0)
                    {
                        float2 w = float2(Noise(q * 0.55 + float2(t * 0.11, 1.7)), Noise(q * 0.55 + float2(4.3, -t * 0.09)));
                        float2 w2 = float2(Noise(q * 1.3 + float2(-t * 0.17, 8.1)), Noise(q * 1.3 + float2(2.9, t * 0.15)));
                        qb = q + ((w - 0.5) * 1.4 + (w2 - 0.5) * 0.5) * bend * 1.9;
                    }
                    float2 g = floor(qb), f = frac(qb);
                    float d1 = 8, d2 = 8;
                    for (int y = -1; y <= 1; y++)
                        for (int x = -1; x <= 1; x++)
                        {
                            float2 o = float2(x, y);
                            float2 h = Hash2(g + o);
                            h = 0.5 + 0.45 * sin(t * (0.6 + 0.5 * h.yx) + 6.2831 * h);
                            float d = length(o + h - f);
                            if (d < d1) { d2 = d1; d1 = d; }
                            else if (d < d2) d2 = d;
                        }
                    c += pow(saturate(1 - (d2 - d1) / width), 3) * (layer == 0 ? 0.75 : 0.5);
                    // the second layer finer and turned, moving the other way
                    q = float2(q.x * 0.8 - q.y * 0.6, q.x * 0.6 + q.y * 0.8) * 1.63 + 7.3;
                    t = -t * 1.3;
                }
                return saturate(c);
            }

            // the outline the pattern sits in (blinds, window, leaves): where its shadow can fall at all
            float Frame(float2 p)
            {
                int s = (int)round(_KfShape);
                if (s == 5) return max(abs(p.x), abs(p.y)) - 0.97; // the window's outer frame around the panes
                return length(p) - 1.0;
            }

            fixed4 frag(v2f i) : SV_Target
            {
                if (_KfDebug > 0.5)
                {
                    if (_KfDebug < 1.5) return fixed4(1, 0, 0, 1);
                    if (_KfDebug < 2.5) return fixed4(frac(i.uvShadow.xy / i.uvShadow.w), i.uvShadow.w > 0 ? 1 : 0, 1);
                    if (_KfDebug < 3.5) return fixed4(saturate(i.uvFalloff.x), saturate(-i.uvFalloff.x), saturate(i.uvFalloff.w), 1);
                    return fixed4(saturate(i.normalDot.x), saturate(-i.normalDot.x), 0, 1);
                }
                float2 uv = i.uvShadow.xy / i.uvShadow.w;
                if (i.uvFalloff.x < 0 || i.uvFalloff.x > 1 || any(uv < 0) || any(uv > 1)) return _KfX2 > 0.5 ? fixed4(0.5, 0.5, 0.5, 1) : _KfMul > 0.5 ? fixed4(1, 1, 1, 0) : fixed4(0, 0, 0, 0);
                float2 p = uv * 2 - 1;
                // the beam's own square: whatever reaches its border fades out there instead of stopping at a hard edge
                float sq = max(abs(p.x), abs(p.y));
                float border = 1 - smoothstep(0.86, 0.99, sq);
                // the shape drawn smaller inside a beam made wider by the same amount: the same size on the surface,
                // with room around it for a soft edge
                p *= max(1, _KfFit);
                float c = cos(_KfSpin), s = sin(_KfSpin);
                p = float2(c * p.x - s * p.y, s * p.x + c * p.y);

                float soft = max(0.005, _KfSoft * 0.5);
                int shape = (int)round(_KfShape);
                if (_KfX2 > 0.5)
                {
                    // light rippling through water on any surface, bright or dark: a little darker between the lines,
                    // brighter on them (multiplied in at twice: 0.5 leaves the surface as it is)
                    float e = _KfColor.a * (1 - smoothstep(0.65, 0.99, sq)); // the web thins out well before the edge
                    e *= lerp(1, 1 - saturate(i.uvFalloff.x), saturate(_KfFalloff));
                    e *= smoothstep(0.05, 0.45, i.normalDot.x);
                    float web = Caustics(p);
                    return fixed4(0.5 * (1 + e * (-0.4 + 1.7 * web * Fill(p))), 1);
                }
                float mask;
                // caustics: the moving light web, fading out towards the edge of the projector's square
                if (shape == 7) mask = Caustics(p) * (1 - smoothstep(0.65, 0.99, sq));
                else mask = 1 - smoothstep(-soft, soft, Shape(p));
                // blinds, window and leaves are where light gets through: as a shadow it's the rest of their outline
                // (the slats, the frame, the leaves) that darkens
                if (_KfMul > 0.5 && shape >= 4 && shape <= 6) mask = (1 - smoothstep(-max(soft, 0.12), max(soft, 0.12), Frame(p))) * (1 - mask);
                mask *= border;
                float dist = saturate(i.uvFalloff.x);
                mask *= lerp(1, 1 - dist, saturate(_KfFalloff));
                // only on what faces it, fading as surfaces turn edge-on (no streaks down them)
                mask *= smoothstep(0.05, 0.45, i.normalDot.x);
                float a = mask * _KfColor.a;
                float3 col = Fill(p);

                if (_KfMul > 0.5) return fixed4(lerp(float3(1, 1, 1), col, a), 1); // shadow / tint
                // paint is blended by its alpha already (multiplying the colour by it too would darken the soft edge)
                if (_KfPaint > 0.5) return fixed4(col, a);
                return fixed4(col * a, a);                                                 // light: added
            }
            ENDCG
        }
    }
    Fallback Off
}
