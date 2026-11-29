"""사막 상단의 길 (sim/caravan.py): 걷기와 배를 함께 따지는 가장 빠른 길 (시간, 초).

칸마다 두 층: 땅 층 (걸을 수 있는 칸, 한 칸에 land_t[y, x]초: 지형마다 다르다)과 배 층 (배가 다니는 물, 한 칸에 sea_step초).
땅 칸과 이웃한 물 칸 사이를 오가면 (배에 타기·내리기) hop초를 더한다. 대각선은 두 옆 칸이 같은 층으로 지날 수 있을 때만.
목표 (거점 앞 땅 칸)에서 넓혀 가며 모든 칸까지 걸리는 시간을 잰다 (out[층, y, x]).
"""
from __future__ import annotations

import numpy as np
from numba import njit

INF = np.float32(1e30)


@njit(cache=True, nogil=True)
def times(walk, nav, ty, tx, land_t, sea_step, hop, out, heap_d, heap_i):
    """out[0] 땅 층, out[1] 배 층에 (ty, tx) 땅 칸까지 걸리는 시간. 반환 없음."""
    H, W = walk.shape
    N = H * W
    out[:, :, :] = INF
    out[0, ty, tx] = 0.0
    heap_d[0] = 0.0
    heap_i[0] = ty * W + tx
    n = 1
    cap = heap_d.shape[0]
    while n > 0:
        d = heap_d[0]
        cur = heap_i[0]
        n -= 1
        heap_d[0] = heap_d[n]
        heap_i[0] = heap_i[n]
        p = 0
        while True:
            l = 2 * p + 1
            if l >= n:
                break
            r = l + 1
            c = l if (r >= n or heap_d[l] < heap_d[r]) else r
            if heap_d[c] < heap_d[p]:
                heap_d[c], heap_d[p] = heap_d[p], heap_d[c]
                heap_i[c], heap_i[p] = heap_i[p], heap_i[c]
                p = c
            else:
                break
        layer = cur // N
        k = cur % N
        y = k // W
        x = k % W
        if d > out[layer, y, x]:
            continue
        for dy in range(-1, 2):
            for dx in range(-1, 2):
                if dy == 0 and dx == 0:
                    continue
                ny = y + dy
                nx = x + dx
                if ny < 0 or ny >= H or nx < 0 or nx >= W:
                    continue
                diag = dy != 0 and dx != 0
                L = 1.4142 if diag else 1.0
                for nl in range(2):
                    if nl == 0:
                        if not walk[ny, nx]:
                            continue
                        if diag and nl == layer and not (walk[y, nx] and walk[ny, x]):
                            continue
                    else:
                        if not nav[ny, nx]:
                            continue
                        if diag and nl == layer and not (nav[y, nx] and nav[ny, x]):
                            continue
                    if nl == layer:
                        step = L * (0.5 * (land_t[y, x] + land_t[ny, nx]) if layer == 0 else sea_step)
                    else:
                        if diag:                         # 타기·내리기는 옆 칸으로만
                            continue
                        step = hop + L * sea_step
                    nd = np.float32(d + step)
                    if nd < out[nl, ny, nx]:
                        out[nl, ny, nx] = nd
                        if n >= cap:
                            continue
                        q = n
                        heap_d[q] = nd
                        heap_i[q] = nl * N + ny * W + nx
                        n += 1
                        while q > 0:
                            pp = (q - 1) // 2
                            if heap_d[pp] > heap_d[q]:
                                heap_d[pp], heap_d[q] = heap_d[q], heap_d[pp]
                                heap_i[pp], heap_i[q] = heap_i[q], heap_i[pp]
                                q = pp
                            else:
                                break


@njit(cache=True, nogil=True)
def descend(walk, nav, out, layer, y, x):
    """시간 지도 out을 따라 (층, y, x)에서 목표 (0초)까지 내려가는 길. 반환: (M, 3) [층, y, x]."""
    H, W = walk.shape
    path = np.empty((H * W * 2, 3), np.int32)
    m = 0
    path[0, 0], path[0, 1], path[0, 2] = layer, y, x
    m = 1
    for _ in range(H * W * 2):
        cur = out[layer, y, x]
        if cur <= 0:
            break
        best, bl, by, bx = cur, layer, y, x
        for dy in range(-1, 2):
            for dx in range(-1, 2):
                if dy == 0 and dx == 0:
                    continue
                ny = y + dy
                nx = x + dx
                if ny < 0 or ny >= H or nx < 0 or nx >= W:
                    continue
                diag = dy != 0 and dx != 0
                for nl in range(2):
                    if nl != layer and diag:
                        continue
                    if nl == 0 and not walk[ny, nx]:
                        continue
                    if nl == 1 and not nav[ny, nx]:
                        continue
                    if nl == layer and diag:
                        if nl == 0 and not (walk[y, nx] and walk[ny, x]):
                            continue
                        if nl == 1 and not (nav[y, nx] and nav[ny, x]):
                            continue
                    v = out[nl, ny, nx]
                    if v < best:
                        best, bl, by, bx = v, nl, ny, nx
        if best >= cur:
            break
        layer, y, x = bl, by, bx
        path[m, 0], path[m, 1], path[m, 2] = layer, y, x
        m += 1
    return path[:m].copy()
