"""Train the face reader on synthetic renders: python tools/train.py [--steps N] [--out PATH]"""
import argparse
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch.utils.data import DataLoader, IterableDataset, get_worker_info

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cubevision.model import FaceNet, split, to_input  # noqa: E402
from cubevision.render import render  # noqa: E402


class Synthetic(IterableDataset):
    def __init__(self, seed: int):
        self.seed = seed

    def __iter__(self):
        info = get_worker_info()
        rng = np.random.default_rng([self.seed, info.id if info else 0, int(time.time() * 1e6) % 2**31])
        while True:
            s = render(rng)
            yield s.image, s.seg, s.normal, s.heat


def fixed_set(n: int, seed: int):
    rng = np.random.default_rng(seed)
    xs = [render(rng) for _ in range(n)]
    return (torch.as_tensor(np.stack([s.image for s in xs])), torch.as_tensor(np.stack([s.seg for s in xs])).long(),
            torch.as_tensor(np.stack([s.normal for s in xs])), torch.as_tensor(np.stack([s.heat for s in xs])))


def losses(out, seg_t, nrm_t, heat_t):
    seg, nrm, heat = split(out)
    w = torch.ones(8, device=out.device)
    w[0] = 0.5
    l_seg = F.cross_entropy(seg, seg_t, weight=w)
    cube = (seg_t > 0).float()
    l_nrm = ((nrm - nrm_t.permute(0, 3, 1, 2)).abs().sum(1) * cube).sum() / cube.sum().clamp(min=1)
    p = torch.sigmoid(heat)
    l_heat = (((p - heat_t) ** 2) * (1 + 20 * heat_t)).mean() * 10
    return l_seg, l_nrm, l_heat


@torch.no_grad()
def evaluate(model, val, dev):
    model.eval()
    img, seg_t, nrm_t, heat_t = val
    correct = total = 0
    cube_ok = cube_n = 0
    ang = []
    for i in range(0, len(img), 32):
        out = model(to_input(img[i : i + 32]).to(dev)).float().cpu()
        seg, nrm, _ = split(out)
        pred = seg.argmax(1)
        t = seg_t[i : i + 32]
        colour = (t >= 1) & (t <= 6)
        correct += ((pred == t) & colour).sum().item()
        total += colour.sum().item()
        cube_ok += ((pred > 0) == (t > 0)).sum().item()
        cube_n += t.numel()
        cos = (nrm * nrm_t[i : i + 32].permute(0, 3, 1, 2)).sum(1).clamp(-1, 1)
        ang.append(torch.rad2deg(torch.acos(cos[t > 0])))
    model.train()
    return correct / max(1, total), cube_ok / cube_n, torch.cat(ang).median().item()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=6000)
    ap.add_argument("--batch", type=int, default=24)
    ap.add_argument("--out", default="out/models/face-reader.pt")
    ap.add_argument("--workers", type=int, default=7)
    ap.add_argument("--every", type=int, default=250)
    ap.add_argument("--init", help="start from these weights (fine-tuning)")
    ap.add_argument("--lr", type=float, default=2e-3)
    a = ap.parse_args()
    dev = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    torch.manual_seed(0)
    model = FaceNet().to(dev)
    if a.init:
        model.load_state_dict(torch.load(a.init, map_location=dev)["model"])
        print(f"starting from {a.init}", flush=True)
    print(f"device {dev}, {sum(p.numel() for p in model.parameters()) / 1e6:.2f} M parameters", flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=a.lr, total_steps=a.steps, pct_start=0.05)
    val = fixed_set(256, 12345)
    loader = DataLoader(Synthetic(1), batch_size=a.batch, num_workers=a.workers, persistent_workers=True, prefetch_factor=4)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    run = np.zeros(3)
    for step, (img, seg_t, nrm_t, heat_t) in enumerate(loader, 1):
        out = model(to_input(img).to(dev))
        ls = losses(out, seg_t.long().to(dev), nrm_t.to(dev), heat_t.to(dev))
        loss = sum(ls)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        sched.step()
        run = 0.98 * run + 0.02 * np.array([x.item() for x in ls])
        if step % 50 == 0:
            print(f"step {step:5d}  {time.time() - t0:6.0f}s", flush=True)
        if step % a.every == 0 or step == a.steps:
            acc, cube, deg = evaluate(model, val, dev)
            print(f"step {step:5d}  {time.time() - t0:6.0f}s  loss seg {run[0]:.3f} normal {run[1]:.3f} heat {run[2]:.3f}  "
                  f"| val colour acc {acc:.3f} cube/not {cube:.3f} normal err {deg:.1f}°", flush=True)
            torch.save({"model": model.state_dict(), "step": step}, a.out)
        if step >= a.steps:
            break


if __name__ == "__main__":
    main()
