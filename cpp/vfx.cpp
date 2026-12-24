// 爆発の炎と煙を3次元の流体として計算し、光の当たり方ごと連番画像へ焼き込む。
// ブラウザでは WebAssembly(SIMD)、確認用には普通の実行ファイルとしてビルドできる(標準ライブラリ不使用)。
typedef unsigned char u8; typedef unsigned int u32;
#ifdef __wasm__
#define API(n) extern "C" __attribute__((export_name(#n)))
#else
#define API(n) extern "C"
#endif
static const int MX = 64, MC = MX * MX * MX, NT = 32, MT = 160;
static int N, NN, NC, kindG, frameNo; static u32 rs; static float cx, cy, cz, Rm; static int b0[3], b1[3]; // 煙のある範囲だけ計算する
static float U[MC], V[MC], W[MC], U2[MC], V2[MC], W2[MC], D[MC], H[MC], D2[MC], H2[MC], D3[MC], H3[MC], P[MC], P2[MC], Q[MC], S0[MC], EX[MC], EY[MC], EZ[MC], LR[MC], LL[MC], LT[MC], LB[MC], LF[MC], Nz[NT * NT * NT];
static u8 outA[MT * MT * 4], outB[MT * MT];
#define RS __restrict__
static inline float mn(float a, float b) { return a < b ? a : b; }
static inline float mxf(float a, float b) { return a > b ? a : b; }
static inline float cl(float x, float a, float b) { return mn(mxf(x, a), b); }
static inline float ss(float a, float b, float x) { x = cl((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }
static inline float sq(float x) { return __builtin_sqrtf(x); }
static inline float fl(float x) { return __builtin_floorf(x); }
static inline float ex(float x) { x = 1 + x * (1.f / 64); if (x < 0) return 0; x *= x; x *= x; x *= x; x *= x; x *= x; return x * x; }
static float rnd() { rs ^= rs << 13; rs ^= rs >> 17; rs ^= rs << 5; return (rs >> 8) * (1.f / 16777216); }
static float rr(float a, float b) { return a + (b - a) * rnd(); }

// 周期する立体ノイズ(-1..1)
static inline float nz(float x, float y, float z) {
  float fx = fl(x), fy = fl(y), fz = fl(z); int i = (int)fx & (NT - 1), j = (int)fy & (NT - 1), k = (int)fz & (NT - 1), I = (i + 1) & (NT - 1), J = (j + 1) & (NT - 1), K = (k + 1) & (NT - 1);
  x -= fx; y -= fy; z -= fz; x = x * x * (3 - 2 * x); y = y * y * (3 - 2 * y); z = z * z * (3 - 2 * z);
#define A(a, b, c) Nz[a + NT * (b + NT * c)]
  float a = A(i, j, k) + (A(I, j, k) - A(i, j, k)) * x, b = A(i, J, k) + (A(I, J, k) - A(i, J, k)) * x, c = A(i, j, K) + (A(I, j, K) - A(i, j, K)) * x, d = A(i, J, K) + (A(I, J, K) - A(i, J, K)) * x;
#undef A
  a += (b - a) * y; c += (d - c) * y; return a + (c - a) * z;
}
struct Tri { int o; float x, y, z; };
static inline Tri tri(float x, float y, float z) { const float m = N - 1.001f; x = cl(x, 0, m); y = cl(y, 0, m); z = cl(z, 0, m); int i = (int)x, j = (int)y, k = (int)z; return { i + N * j + NN * k, x - i, y - j, z - k }; }
static inline float at(const float *f, const Tri &t) {
  const float *p = f + t.o, *q = p + NN; float a = p[0] + (p[1] - p[0]) * t.x, b = p[N] + (p[N + 1] - p[N]) * t.x, c = q[0] + (q[1] - q[0]) * t.x, d = q[N] + (q[N + 1] - q[N]) * t.x; a += (b - a) * t.y; c += (d - c) * t.y; return a + (c - a) * t.z;
}
static inline void lim(const float *f, const Tri &t, float &lo, float &hi) { const float *p = f + t.o, *q = p + NN; const float v[8] = { p[0], p[1], p[N], p[N + 1], q[0], q[1], q[N], q[N + 1] }; lo = hi = v[0]; for (int i = 1; i < 8; i++) { lo = mn(lo, v[i]); hi = mxf(hi, v[i]); } }

API(memA) u8 *memA() { return outA; }
API(memB) u8 *memB() { return outB; }

// kind 0: 空中で弾ける  1: 地面で弾けて立ちのぼる
API(init) void init(int kind, u32 seed, int n) {
  N = n > MX ? MX : n; NN = N * N; NC = NN * N; kindG = kind; frameNo = 0; rs = seed * 2654435761u + 12345u; if (!rs) rs = 1; for (int i = 0; i < 20; i++) rnd();
  for (int i = 0; i < NT * NT * NT; i++) Nz[i] = rnd() * 2 - 1;
  for (int i = 0; i < NC; i++) U[i] = V[i] = W[i] = EX[i] = EY[i] = EZ[i] = D[i] = H[i] = P[i] = S0[i] = 0;
  // 大小の火種をばらまく。膨らむ力(S0)に差をつけて、いびつなカリフラワー状にする
  const int B = 15; float b[B][5]; const float c = N * .5f, by = kind ? N * .07f : N * .40f;
  for (int i = 0; i < B; i++) { float a = rnd() * 6.2832f, e = kind ? rnd() * .9f : rnd() * 2 - 1, q = sq(1 - e * e), d = N * (i < 3 ? .02f : rr(.05f, .125f)); float s = a - 3.14159f, sn = 1.27324f * s - .405285f * s * (s < 0 ? -s : s), t = s + 1.5708f; if (t > 3.14159f) t -= 6.28319f; float cs = 1.27324f * t - .405285f * t * (t < 0 ? -t : t); b[i][0] = c + cs * q * d; b[i][1] = by + e * d * (kind ? 1.3f : 1); b[i][2] = c + sn * q * d; b[i][3] = N * rr(.028f, .062f); b[i][4] = rr(.45f, 1.5f); }
  for (int k = 1; k < N - 1; k++) for (int j = 1; j < N - 1; j++) for (int i = 1; i < N - 1; i++) {
    float g = 0, h = 0, w = 1 + .5f * nz(i * .31f, j * .31f, k * .31f); for (int m = 0; m < B; m++) { float x = i - b[m][0], y = j - b[m][1], z = k - b[m][2], r = b[m][3], e = ex(-(x * x + y * y + z * z) / (r * r) * w); g = mxf(g, e); h += e * b[m][4]; }
    // 爆風: 各火種を湧き出しとみなした速度場を厳密解で足し、向きごとの強弱で噴き出しを作る
    float vx = 0, vy = 0, vz = 0; for (int m = 0; m < B; m++) for (int q = 0; q <= kind; q++) { float x = i - b[m][0], y = j - (q ? -b[m][1] : b[m][1]), z = k - b[m][2], r = b[m][3] * 1.3f, l = x * x + y * y + z * z, t = l < r * r ? 1 / (r * r * r) : 1 / (l * sq(l)); t *= b[m][4]; vx += x * t; vy += y * t; vz += z * t; }
    { float x = i - c, y = j - by, z = k - c, l = 1 / (sq(x * x + y * y + z * z) + 1); x *= l; y *= l; z *= l; float a = 1 + .75f * nz(x * 2.1f + 9, y * 2.1f + 9, z * 2.1f + 9) + .4f * nz(x * 4.7f + 3, y * 4.7f + 5, z * 4.7f + 7); a = mxf(a, .12f); const float K = N * N * N * (kind ? .0060f : .0046f) / B; EX[i + N * j + NN * k] = vx * a * K; EY[i + N * j + NN * k] = vy * a * K * (kind ? .8f : 1); EZ[i + N * j + NN * k] = vz * a * K; }
    int o = i + N * j + NN * k; D[o] = ss(.12f, .6f, g) * 1.5f; H[o] = ss(.1f, .55f, g) * (.85f + .15f * w); S0[o] = h * (.7f + .6f * w);
  }
  cx = cz = c; cy = by; Rm = N * .1f; for (int a = 0; a < 3; a++) { b0[a] = 1; b1[a] = N - 1; }
}
static void project(float dv, int it) {
  for (int k = 1; k < N - 1; k++) for (int j = 1; j < N - 1; j++) { const int o = N * j + NN * k; const float *RS u = U + o, *RS v = V + o, *RS w = W + o, *RS s = S0 + o; float *RS q = Q + o; for (int i = 1; i < N - 1; i++) q[i] = .5f * (u[i + 1] - u[i - 1] + v[i + N] - v[i - N] + w[i + NN] - w[i - NN]) - dv * s[i]; }
  float *a = P, *b = P2; for (int i = 0; i < NC; i++) P2[i] = 0;
  for (int t = 0; t < it; t++) {
    for (int k = 1; k < N - 1; k++) for (int j = 1; j < N - 1; j++) { const int o = N * j + NN * k; const float *RS p = a + o, *RS q = Q + o; float *RS r = b + o; for (int i = 1; i < N - 1; i++) r[i] = (p[i - 1] + p[i + 1] + p[i - N] + p[i + N] + p[i - NN] + p[i + NN] - q[i]) * (1.f / 6); }
    if (kindG) for (int k = 0; k < N; k++) for (int i = 0; i < N; i++) b[i + NN * k] = b[i + N + NN * k]; // 地面は通り抜けない
    float *x = a; a = b; b = x;
  }
  for (int k = 1; k < N - 1; k++) for (int j = 1; j < N - 1; j++) { const int o = N * j + NN * k; const float *RS p = a + o; float *RS u = U + o, *RS v = V + o, *RS w = W + o; for (int i = 1; i < N - 1; i++) { u[i] -= .5f * (p[i + 1] - p[i - 1]); v[i] -= .5f * (p[i + N] - p[i - N]); w[i] -= .5f * (p[i + NN] - p[i - NN]); } }
  if (a != P) for (int i = 0; i < NC; i++) P[i] = a[i];
}
static void sub(float dt, float t) {
  // 渦を補強: 細かい巻き込みが計算の粗さで消えないようにする
  const int x0 = b0[0] > 2 ? b0[0] : 2, y0 = b0[1] > 2 ? b0[1] : 2, z0 = b0[2] > 2 ? b0[2] : 2, x1 = b1[0] < N - 2 ? b1[0] : N - 2, y1 = b1[1] < N - 2 ? b1[1] : N - 2, z1 = b1[2] < N - 2 ? b1[2] : N - 2;
  float *cxv = U2, *cyv = V2, *czv = W2, *m = Q;
  for (int k = 1; k < N - 1; k++) for (int j = 1; j < N - 1; j++) for (int i = 1; i < N - 1; i++) { int o = i + N * j + NN * k; float a = .5f * (W[o + N] - W[o - N] - V[o + NN] + V[o - NN]), b = .5f * (U[o + NN] - U[o - NN] - W[o + 1] + W[o - 1]), c = .5f * (V[o + 1] - V[o - 1] - U[o + N] + U[o - N]); cxv[o] = a; cyv[o] = b; czv[o] = c; m[o] = sq(a * a + b * b + c * c); }
  const float ep = .32f * dt, bu = N * .52f * dt, sc = 56.f / N;
  for (int k = z0; k < z1; k++) for (int j = y0; j < y1; j++) for (int i = x0; i < x1; i++) {
    int o = i + N * j + NN * k; float x = m[o + 1] - m[o - 1], y = m[o + N] - m[o - N], z = m[o + NN] - m[o - NN], l = ep / (sq(x * x + y * y + z * z) + 1e-4f); x *= l; y *= l; z *= l;
    float h = H[o]; if (D[o] + h < .003f) continue; float g = 1 + 1.4f * nz(i * .17f * sc, j * .17f * sc - t * 2, k * .17f * sc);
    U[o] += (y * czv[o] - z * cyv[o]) * 9; V[o] += (z * cxv[o] - x * czv[o]) * 9 + bu * (h * 1.7f * g - D[o] * .05f); W[o] += (x * cyv[o] - y * cxv[o]) * 9;
  }
  const float bl = ex(-t * 9) * 9; project(0, 16);
  const bool ek = bl > .02f; if (ek) for (int i = 0; i < NC; i++) { U[i] += EX[i] * bl; V[i] += EY[i] * bl; W[i] += EZ[i] * bl; }
  const float dr = ex(-dt * 1.5f);
  for (int i = 0; i < NC; i++) { U2[i] = U[i] * dr; V2[i] = V[i] * dr; W2[i] = W[i] * dr; D2[i] = D[i]; H2[i] = H[i]; D3[i] = 0; H3[i] = 0; }
#define BOX for (int k = z0; k < z1; k++) for (int j = kindG ? 0 : y0; j < y1; j++) for (int i = x0; i < x1; i++)
  BOX { int o = i + N * j + NN * k; Tri a = tri(i - U[o] * dt, j - V[o] * dt, k - W[o] * dt); U2[o] = at(U, a) * dr; V2[o] = at(V, a) * dr; W2[o] = at(W, a) * dr; D2[o] = at(D, a); H2[o] = at(H, a); }
  BOX { // 往復させて誤差を打ち消し、輪郭を鋭く保つ
    int o = i + N * j + NN * k; if (D2[o] + H2[o] < 2e-3f) continue; Tri b = tri(i + U[o] * dt, j + V[o] * dt, k + W[o] * dt), a = tri(i - U[o] * dt, j - V[o] * dt, k - W[o] * dt); float lo, hi; lim(D, a, lo, hi); D3[o] = cl(D2[o] + .5f * (D[o] - at(D2, b)), lo, hi); lim(H, a, lo, hi); H3[o] = cl(H2[o] + .5f * (H[o] - at(H2, b)), lo, hi);
  }
  int n0[3] = { N, N, N }, n1[3] = { 0, 0, 0 }; const float fd = ex(-dt * .14f); float sw = 0, sx = 0, sy = 0, sz = 0, s2 = 0;
  for (int k = 0; k < N; k++) for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) {
    int o = i + N * j + NN * k; float d = D3[o], h = H3[o]; float s = mn(S0[o] * bl * dt * 1.5f, .6f); d += s * (1.6f - d); h += s * (1 - h);
    float e = mn(mn(mn(i, N - 1 - i), mn(k, N - 1 - k)), kindG ? N - 1 - j : mn(j, N - 1 - j)); if (e < 3) { d *= .7f; h *= .7f; }
    if (kindG && j < 3) { h *= .96f; d *= .97f; } h -= dt * (.75f * h * h * h + .42f * h + .10f); if (h < 1e-3f) h = 0; d *= fd; if (d < 1e-3f) d = 0; else { if (i < n0[0]) n0[0] = i; if (j < n0[1]) n0[1] = j; if (k < n0[2]) n0[2] = k; if (i > n1[0]) n1[0] = i; if (j > n1[1]) n1[1] = j; if (k > n1[2]) n1[2] = k; } D[o] = d; H[o] = h; { const float q = ek ? bl * .82f : 0; U[o] = U2[o] - EX[o] * q; V[o] = V2[o] - EY[o] * q; W[o] = W2[o] - EZ[o] * q; } sw += d; sx += d * i; sy += d * j; sz += d * k; s2 += d * ((i - cx) * (i - cx) + (j - cy) * (j - cy) + (k - cz) * (k - cz));
  }
  for (int a = 0; a < 3; a++) { b0[a] = n0[a] - 5; b1[a] = n1[a] + 6; }
  if (kindG) for (int k = 0; k < N; k++) for (int i = 0; i < N; i++) V[i + NN * k] = 0;
  if (sw > 0) { cx = sx / sw; cy = sy / sw; cz = sz / sw; Rm = sq(s2 / sw); }
}
static float T0;
API(step) void step(float dt) { if (!frameNo) T0 = 0; dt *= .45f + 1.35f * mn(frameNo * (1.f / 20), 1); const int n = frameNo < 9 ? 2 : 1; for (int i = 0; i < n; i++) { sub(dt / n, T0); T0 += dt / n; } frameNo++; }

// 光を1方向から通し、隣へ少しにじませながら減衰させる(煙の自己影)
static void sweep(const float *RS d, float *RS o, int sa, int a, int b, bool rev, float k) {
  for (int s = 0; s < N; s++) { int p = rev ? N - 1 - s : s, q = rev ? p + 1 : p - 1; for (int v = 0; v < N; v++) for (int u = 0; u < N; u++) { int i = p * sa + u * a + v * b; if (!s) { o[i] = 1; continue; } int j = q * sa + u * a + v * b; float l = o[j] * ex(-d[j] * k); if (u > 0 && v > 0 && u < N - 1 && v < N - 1) l = l * .6f + .1f * (o[j - a] + o[j + a] + o[j - b] + o[j + b]) * ex(-d[j] * k); o[i] = l; } }
}
API(render) void render(int T, float dens) {
  const float sc = 56.f / N, k = .30f * sc * dens; const float *E = D; const float f = 5.2f / mxf(Rm, N * .06f), age = T0;
  sweep(E, LR, 1, N, NN, true, k); sweep(E, LL, 1, N, NN, false, k); sweep(E, LT, N, 1, NN, true, k); sweep(E, LB, N, 1, NN, false, k); sweep(E, LF, NN, 1, N, true, k);
  const float st = .72f, g = (float)(N - 1) / T; const int ns = (int)((N - 1) / st);
  for (int j = 0; j < T; j++) for (int i = 0; i < T; i++) {
    float x = (i + .5f) * g, y = (j + .5f) * g, tr = 1, r = 0, l = 0, t = 0, b = 0, fr = 0, em = 0, ew = 0;
    for (int s = 0; s < ns && tr > .012f; s++) {
      float z = N - 1.01f - s * st; int c = (int)x + N * (int)y + NN * (int)z; if (D[c] + D[c + 1] + D[c + N] + D[c + N + 1] < .004f) { s++; continue; }
      float px = (x - cx) * f, py = (y - cy) * f - age * .5f, pz = (z - cz) * f; float n1 = nz(px, py, pz), n2 = nz(px * 2.1f + 5, py * 2.1f + 3, pz * 2.1f + 9), n3 = nz(px * 4.3f + 1, py * 4.3f + 7, pz * 4.3f + 2);
      float wob = sc > 1.2f ? .8f : 1.15f; Tri q = tri(x + (n1 + n2 * .6f) * wob, y + (n2 - n1 * .6f) * wob, z); float d = at(D, q); d -= (.12f + .15f * (n1 * .35f + n2 * .45f + n3 * .4f)) * (1.15f - mn(d, 1)) ; if (d <= .004f) continue; d *= 1 + .5f * n2 + .4f * n3;
      float a = 1 - ex(-mxf(d, 0) * k * st * 2.6f), w = tr * a; r += w * at(LR, q); l += w * at(LL, q); t += w * at(LT, q); b += w * at(LB, q); fr += w * at(LF, q); float h = at(H, q); h = mxf(0, h + (n2 * .10f + n3 * .09f) * ss(0, .3f, h)); em += w * h; ew += w; tr *= 1 - a;
    }
    float al = 1 - tr, o = ew > 1e-4f ? 1 / ew : 0; float bx = 1, u = (i + .5f) / T, v = (j + .5f) / T; bx = ss(0, .06f, u) * ss(1, .94f, u) * ss(1, .94f, v) * (kindG ? 1 : ss(0, .06f, v)); al *= bx;
    u8 *A = outA + (j * T + i) * 4; A[0] = (u8)(cl(.5f + (r - l) * o * .62f, 0, 1) * 255); A[1] = (u8)(cl(.5f + (t - b) * o * .62f, 0, 1) * 255); A[2] = (u8)(cl(sq(cl((r + l + t + b + fr * 2) * o * (1.f / 6), 0, 1)), 0, 1) * 255); A[3] = (u8)(cl(al, 0, 1) * 255); outB[j * T + i] = (u8)(cl(em * o, 0, 1) * 255);
  }
}
#ifndef __wasm__
#include <cstdio>
#include <cstdlib>
#include <ctime>
int main(int c, char **v) { int kind = atoi(v[1]), n = atoi(v[2]), T = atoi(v[3]), F = atoi(v[4]); init(kind, atoi(v[5]), n); FILE *a = fopen(v[6], "wb"); for (int f = 0; f < F; f++) { clock_t t0 = clock(); step((float)atof(v[7])); static double ts; ts += (clock() - t0) / 1e6; if (f == F - 1) fprintf(stderr, "sim%.2fs ", ts); render(T, 1); fwrite(outA, 1, T * T * 4, a); fwrite(outB, 1, T * T, a); fprintf(stderr, "%d:R%.1f y%.1f ", f, Rm, cy); } fclose(a); fprintf(stderr, "cpu%.2fs\n", clock() / 1e6); }
#endif
