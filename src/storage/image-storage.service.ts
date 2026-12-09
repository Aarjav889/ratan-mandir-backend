import { HttpException, Injectable } from "@nestjs/common";
import { v2 as cloudinary } from "cloudinary";
import { put } from "@vercel/blob";
import { randomUUID } from "crypto";

/**
 * Uploads an image and returns its public URL.
 * Provider order: Cloudinary (free tier) if CLOUDINARY_* is set, else Vercel
 * Blob if BLOB_READ_WRITE_TOKEN is set, else a 503 telling the admin to paste
 * an image URL instead.
 */
@Injectable()
export class ImageStorageService {
  private cloudinaryConfigured(): boolean {
    return !!(
      process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
    );
  }

  isConfigured(): boolean {
    return this.cloudinaryConfigured() || !!process.env.BLOB_READ_WRITE_TOKEN;
  }

  async upload(file: { buffer: Buffer; mimetype: string; originalname: string }, folder: string): Promise<string> {
    if (this.cloudinaryConfigured()) {
      cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
        secure: true,
      });
      return new Promise<string>((resolve, reject) => {
        cloudinary.uploader
          .upload_stream({ folder: `ratan-mandir/${folder}`, resource_type: "image" }, (error, result) => {
            if (error || !result) return reject(error ?? new Error("Upload failed"));
            resolve(result.secure_url);
          })
          .end(file.buffer);
      });
    }

    if (process.env.BLOB_READ_WRITE_TOKEN) {
      const extension = file.originalname.includes(".") ? file.originalname.split(".").pop() : "jpg";
      const pathname = `${folder}/${Date.now()}-${randomUUID().slice(0, 8)}.${extension}`;
      const blob = await put(pathname, file.buffer, { access: "public", contentType: file.mimetype });
      return blob.url;
    }

    throw new HttpException(
      {
        error:
          "Image upload isn't set up yet — add Cloudinary (CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET) to the backend environment, or paste an image URL instead.",
      },
      503
    );
  }
}
