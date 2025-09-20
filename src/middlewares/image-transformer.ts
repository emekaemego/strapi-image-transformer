import { Context, Next } from "koa";
import path from "path";
import fs from "fs/promises";
import sharp from "sharp";
import crypto from "crypto";

const SupportedSizes = [16, 32, 50, 100, 160, 240, 300, 480, 600, 1024, 2048];
const SupportedCropModes = ["cover", "contain", "inside", "outside"];

const SupportedFilters: Record<string, (val: string) => boolean> = {
  grayscale: () => true,
  blur: (val) => !isNaN(Number(val)) && Number(val) > 0 && Number(val) <= 5,
  sharpen: () => true,
  brightness: (val) =>
    !isNaN(Number(val)) && Number(val) > 0 && Number(val) <= 2,
  contrast: (val) => !isNaN(Number(val)) && Number(val) > 0 && Number(val) <= 3,
};

const Profiles: Record<string, any> = {
  "hero-banner": { w: 1200, h: 480, fit: "cover" },
  thumbnail: { w: 300, h: 300, fit: "cover" },
};

export default (config: any, { strapi }: { strapi: any }) => {
  return async (ctx: Context, next: Next) => {
    if (!ctx.path.startsWith("/uploads/")) return next();

    const originalPath = path.join(strapi.dirs.static.public, ctx.path);
    try {
      await fs.access(originalPath);
    } catch {
      return next();
    }

    const query = ctx.query;
    const { w, h, profile, fit, ...filters } = query;

    let transformOptions: any = {};

    if (profile && Profiles[profile as string]) {
      transformOptions = Profiles[profile as string];
    } else {
      const width = w ? parseInt(w as string, 10) : undefined;
      const height = h ? parseInt(h as string, 10) : undefined;

      if (
        (width && !SupportedSizes.includes(width)) ||
        (height && !SupportedSizes.includes(height))
      ) {
        return next();
      }

      transformOptions.w = width;
      transformOptions.h = height;
      transformOptions.fit =
        fit && SupportedCropModes.includes(fit as string) ? fit : "cover";
    }

    const validFilters: Record<string, string> = {};

    for (const [filter, value] of Object.entries(filters)) {
      if (SupportedFilters[filter]) {
        const isValid = SupportedFilters[filter](value as string);
        if (isValid) validFilters[filter] = value as string;
      }
    }

    const hasSize = transformOptions.w || transformOptions.h;
    const hasFilters = Object.keys(validFilters).length > 0;

    if (!hasSize && !hasFilters) {
      return next();
    }

    const cacheKey = crypto
      .createHash("md5")
      .update(ctx.path + JSON.stringify({ transformOptions, validFilters }))
      .digest("hex");

    const ext = path.extname(ctx.path);
    const cacheDir = path.join(strapi.dirs.static.public, "uploads", "cache");
    const cachePath = path.join(cacheDir, `${cacheKey}${ext}`);

    try {
      await fs.access(cachePath);
      ctx.path = `/uploads/cache/${cacheKey}${ext}`;
      return next();
    } catch {}

    try {
      await fs.mkdir(cacheDir, { recursive: true });

      let image = sharp(originalPath);

      if (transformOptions.w || transformOptions.h) {
        image = image.resize({
          width: transformOptions.w,
          height: transformOptions.h,
          fit: transformOptions.fit,
        });
      }

      for (const [filter, value] of Object.entries(validFilters)) {
        switch (filter) {
          case "grayscale":
            image = image.grayscale();
            break;
          case "blur":
            image = image.blur(Number(value));
            break;
          case "sharpen":
            image = image.sharpen();
            break;
          case "brightness":
            image = image.modulate({ brightness: parseFloat(value) });
            break;
          case "contrast":
            image = image.linear(parseFloat(value), 0);
            break;
        }
      }

      const buffer = await image.toBuffer();
      await fs.writeFile(cachePath, buffer);

      ctx.path = `/uploads/cache/${cacheKey}${ext}`;
      return next();
    } catch (err) {
      console.error("Image transform error:", err);
      return next();
    }
  };
};
