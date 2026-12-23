"""A small U-Net that reads every pixel: colour class, face direction, and square-centre heat."""
from __future__ import annotations

import torch
from torch import nn
import torch.nn.functional as F

N_SEG = 8  # 0 not cube, 1–6 colours, 7 gap
OUT = N_SEG + 3 + 1  # seg logits, normal xyz, heat logit


def block(cin: int, cout: int) -> nn.Sequential:
    return nn.Sequential(
        nn.Conv2d(cin, cout, 3, padding=1, bias=False), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
        nn.Conv2d(cout, cout, 3, padding=1, bias=False), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
    )


class FaceNet(nn.Module):
    def __init__(self, base: int = 32):
        super().__init__()
        c = [base, base * 2, base * 4, base * 8, base * 8]
        # The first block works at half resolution (stride 2): four times less work, and a
        # cube square is still several pixels wide. Outputs are scaled back up at the end.
        stem = nn.Sequential(nn.Conv2d(3, c[0], 3, stride=2, padding=1, bias=False), nn.BatchNorm2d(c[0]), nn.ReLU(inplace=True), *block(c[0], c[0]))
        self.enc = nn.ModuleList([stem] + [block(c[i], c[i + 1]) for i in range(4)])
        self.dec = nn.ModuleList([block(c[i + 1] + c[i], c[i]) for i in reversed(range(4))])
        self.head = nn.Conv2d(c[0], OUT, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        """x: N×3×H×W with H and W multiples of 32."""
        skips = []
        for i, e in enumerate(self.enc):
            x = e(x if i == 0 else F.max_pool2d(x, 2))
            skips.append(x)
        x = skips.pop()
        for d in self.dec:
            s = skips.pop()
            x = d(torch.cat([F.interpolate(x, size=s.shape[-2:], mode="bilinear", align_corners=False), s], 1))
        return F.interpolate(self.head(x), scale_factor=2, mode="bilinear", align_corners=False)


def to_input(bgr_batch) -> torch.Tensor:
    """uint8 BGR N×H×W×3 (numpy or tensor) → float RGB N×3×H×W in −1..1."""
    t = torch.as_tensor(bgr_batch).flip(-1).permute(0, 3, 1, 2).float()
    return t / 127.5 - 1


def split(out: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    seg = out[:, :N_SEG]
    normal = F.normalize(out[:, N_SEG : N_SEG + 3], dim=1)
    heat = out[:, N_SEG + 3]
    return seg, normal, heat
