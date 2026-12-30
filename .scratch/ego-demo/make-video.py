"""Assemble captured screencast frames into an annotated MP4."""
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent
FRAMES = OUT / "frames"
steps = json.loads((OUT / "steps.json").read_text(encoding="utf-8"))
names = sorted(FRAMES.glob("frame_*.jpg"))

LABELS = {
    "01-recipes-library": "1. 配方库（原厂功能）：/notebook/recipes",
    "01-recipes-preset": "1. 打开内置常用配方（如 PBS 10×）",
    "02-chemicals-database": "2. 化学品库：CAS 号与分子量来源",
    "03-notebook-formulation": "3. 实验记录本 Formulation 块",
    "04-type-CAS-in-formulation": "4. 输入 CAS 77-86-1 搜索数据库试剂",
    "04-cas-suggestion-list": "4. 建议列表显示名称 / MW / CAS / 内置",
    "05-pick-Tris-base": "5. 选中 Tris base，自动带出 MW 121.14",
    "06-weigh-and-calculate": "6. 填入称量质量，自动算摩尔数 / 当量 / wt%",
    "07-save-to-library": "7. Save to library 保存到配方库",
    "08-recipe-in-library": "8. 配方库中出现刚保存的按质量配方",
    "08-recipe-detail": "8. 打开新配方：NaCl + Tris base",
    "09-reaction-block": "9. Reaction 块（化学模块新增）",
    "10-reaction-CAS-glucose": "10. 输入 CAS 50-99-7，经 /notebook/api/reaction 补齐 MW",
    "11-reaction-CAS-sucrose": "11. 产物 CAS 57-50-1 自动补齐，含配平 / 产量校验",
}

first = cv2.imread(str(names[0]))
h, w = first.shape[:2]
font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 20)
bar = 40
writer = cv2.VideoWriter(str(OUT / "chem-formulation-recipe-demo.mp4"),
                         cv2.VideoWriter_fourcc(*"mp4v"), 10, (w, h + bar))

stage = ""
for idx, fp in enumerate(names, 1):
    img = cv2.imread(str(fp))
    if img is None:
        continue
    img = cv2.resize(img, (w, h))
    canvas = np.zeros((h + bar, w, 3), dtype=np.uint8)
    canvas[:h] = img
    current = steps[idx - 1]["stage"] if idx - 1 < len(steps) else stage
    stage = current
    pil = Image.fromarray(cv2.cvtColor(canvas[0:bar], cv2.COLOR_BGR2RGB))
    d = ImageDraw.Draw(pil)
    d.rectangle([0, 0, w, bar], fill=(24, 28, 36))
    d.text((14, 8), LABELS.get(current, current), font=font, fill=(240, 244, 250))
    canvas[0:bar] = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
    writer.write(canvas)
writer.release()
print("VIDEO", OUT / "chem-formulation-recipe-demo.mp4", "FRAMES", len(names), "FPS 10", "DURATION", round(len(names) / 10, 1), "s")
