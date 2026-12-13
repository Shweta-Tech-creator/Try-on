/**
 * Studio and lifestyle backdrop renderer used both behind the live WebGL viewport
 * and inside the high-resolution product photo exporter.
 */

export function drawBackgroundToCanvas(ctx, width, height, bgId, customImage = null) {
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (bgId === "custom" && customImage) {
    // Cover-fit custom image without distortion
    const iw = customImage.naturalWidth || customImage.width;
    const ih = customImage.naturalHeight || customImage.height;
    if (iw > 0 && ih > 0) {
      const scale = Math.max(width / iw, height / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (width - dw) * 0.5;
      const dy = (height - dh) * 0.5;
      ctx.drawImage(customImage, dx, dy, dw, dh);
      // Subtle floor grounding vignette
      const vig = ctx.createLinearGradient(0, height * 0.65, 0, height);
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.16)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      return;
    }
  }

  const horizon = Math.round(height * 0.76);

  if (bgId === "white_studio") {
    const wall = ctx.createRadialGradient(
      width * 0.5, height * 0.36, width * 0.05,
      width * 0.5, height * 0.44, Math.max(width, height) * 0.85
    );
    wall.addColorStop(0, "#ffffff");
    wall.addColorStop(0.65, "#fafbfc");
    wall.addColorStop(1, "#eceff3");
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, width, height);

    const sweep = ctx.createLinearGradient(0, horizon - height * 0.06, 0, height);
    sweep.addColorStop(0, "rgba(232, 236, 242, 0)");
    sweep.addColorStop(0.45, "rgba(226, 231, 238, 0.55)");
    sweep.addColorStop(1, "#dfe4ec");
    ctx.fillStyle = sweep;
    ctx.fillRect(0, horizon - height * 0.06, width, height - (horizon - height * 0.06));
  } else if (bgId === "grey_studio") {
    const wall = ctx.createRadialGradient(
      width * 0.5, height * 0.35, width * 0.04,
      width * 0.5, height * 0.45, Math.max(width, height) * 0.85
    );
    wall.addColorStop(0, "#e3e6eb");
    wall.addColorStop(0.55, "#c9ced6");
    wall.addColorStop(1, "#9ea4b0");
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, width, height);

    const floor = ctx.createLinearGradient(0, horizon, 0, height);
    floor.addColorStop(0, "rgba(140, 146, 158, 0.15)");
    floor.addColorStop(1, "rgba(116, 122, 134, 0.55)");
    ctx.fillStyle = floor;
    ctx.fillRect(0, horizon, width, height - horizon);
  } else if (bgId === "fashion_studio") {
    const wall = ctx.createLinearGradient(0, 0, width * 0.25, height);
    wall.addColorStop(0, "#f3ece4");
    wall.addColorStop(0.55, "#e6dcd0");
    wall.addColorStop(1, "#cbbca9");
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, width, height);

    // Soft editorial key-light shaft
    const beam = ctx.createRadialGradient(
      width * 0.34, height * 0.28, width * 0.04,
      width * 0.45, height * 0.42, width * 0.72
    );
    beam.addColorStop(0, "rgba(255, 250, 242, 0.65)");
    beam.addColorStop(1, "rgba(255, 250, 242, 0)");
    ctx.fillStyle = beam;
    ctx.fillRect(0, 0, width, height);

    const floor = ctx.createLinearGradient(0, horizon - 12, 0, height);
    floor.addColorStop(0, "rgba(170, 154, 136, 0)");
    floor.addColorStop(0.2, "rgba(170, 154, 136, 0.25)");
    floor.addColorStop(1, "rgba(142, 126, 108, 0.5)");
    ctx.fillStyle = floor;
    ctx.fillRect(0, horizon - 12, width, height - horizon + 12);
  } else if (bgId === "outdoor") {
    // Daylight sky + sunlit architectural terrace horizon
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, "#9dc3df");
    sky.addColorStop(0.55, "#cde0ed");
    sky.addColorStop(1, "#eef2f4");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, horizon);

    // Soft architectural buildings / trees in distant bokeh
    ctx.fillStyle = "rgba(210, 218, 224, 0.55)";
    ctx.fillRect(width * 0.04, horizon - height * 0.16, width * 0.18, height * 0.16);
    ctx.fillRect(width * 0.74, horizon - height * 0.21, width * 0.22, height * 0.21);
    ctx.fillStyle = "rgba(164, 184, 166, 0.36)";
    ctx.beginPath();
    ctx.arc(width * 0.22, horizon - height * 0.05, width * 0.12, Math.PI, 0);
    ctx.arc(width * 0.72, horizon - height * 0.04, width * 0.11, Math.PI, 0);
    ctx.fill();

    // Sunlit stone terrace floor
    const stone = ctx.createLinearGradient(0, horizon, 0, height);
    stone.addColorStop(0, "#dedbd4");
    stone.addColorStop(1, "#beb8ae");
    ctx.fillStyle = stone;
    ctx.fillRect(0, horizon, width, height - horizon);

    ctx.strokeStyle = "rgba(155, 148, 138, 0.35)";
    ctx.lineWidth = Math.max(1, width * 0.0015);
    ctx.beginPath();
    ctx.moveTo(0, horizon);
    ctx.lineTo(width, horizon);
    ctx.stroke();
  } else if (bgId === "showroom") {
    // Minimalist boutique interior with gallery wall paneling & concrete floor
    const wall = ctx.createLinearGradient(0, 0, 0, horizon);
    wall.addColorStop(0, "#edeae4");
    wall.addColorStop(1, "#dcd6cc");
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, width, horizon);

    // Subtle boutique wall trim panels
    ctx.strokeStyle = "rgba(170, 162, 150, 0.45)";
    ctx.lineWidth = Math.max(1.5, width * 0.002);
    const padX = width * 0.08;
    const panelW = (width - padX * 4) / 3;
    for (let i = 0; i < 3; i++) {
      const px = padX + i * (panelW + padX);
      ctx.strokeRect(px, height * 0.08, panelW, horizon - height * 0.15);
    }

    // Skirting baseboard
    ctx.fillStyle = "#cfc8bd";
    ctx.fillRect(0, horizon - height * 0.03, width, height * 0.03);

    // Brushed showroom floor
    const floor = ctx.createLinearGradient(0, horizon, 0, height);
    floor.addColorStop(0, "#c8c2b9");
    floor.addColorStop(1, "#aba49a");
    ctx.fillStyle = floor;
    ctx.fillRect(0, horizon, width, height - horizon);
  } else {
    ctx.fillStyle = "#f4f5f7";
    ctx.fillRect(0, 0, width, height);
  }

  ctx.restore();
}
