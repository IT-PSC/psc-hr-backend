import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

@Injectable()
export class CloudinaryService {
  private readonly enabled: boolean;

  constructor(private readonly config: ConfigService) {
    const url = this.config.get<string>('CLOUDINARY_URL')?.trim();
    const cloudName = this.config.get<string>('CLOUDINARY_CLOUD_NAME')?.trim();
    const apiKey = this.config.get<string>('CLOUDINARY_API_KEY')?.trim();
    const apiSecret = this.config.get<string>('CLOUDINARY_API_SECRET')?.trim();

    if (url) {
      cloudinary.config({ cloudinary_url: url, secure: true });
      this.enabled = true;
    } else if (cloudName && apiKey && apiSecret) {
      cloudinary.config({
        cloud_name: cloudName,
        api_key: apiKey,
        api_secret: apiSecret,
        secure: true,
      });
      this.enabled = true;
    } else {
      this.enabled = false;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  assertImage(file: { mimetype?: string; size?: number; buffer?: Buffer }) {
    if (!file.buffer?.length) {
      throw new BadRequestException('file is required');
    }
    if (!file.mimetype?.startsWith('image/')) {
      throw new BadRequestException('Only image uploads are allowed');
    }
    if ((file.size ?? file.buffer.length) > MAX_IMAGE_BYTES) {
      throw new BadRequestException('Image must be 5MB or smaller');
    }
  }

  async uploadImage(
    buffer: Buffer,
    folder: string,
  ): Promise<UploadApiResponse> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('Image uploads are not configured');
    }
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: 'image',
          overwrite: false,
        },
        (error, result) => {
          if (error || !result) {
            reject(error ?? new Error('Cloudinary upload failed'));
            return;
          }
          resolve(result);
        },
      );
      stream.end(buffer);
    });
  }

  publicIdFromUrl(url: string): string | null {
    try {
      const parsed = new URL(url);
      if (!parsed.hostname.includes('cloudinary.com')) return null;
      const match = parsed.pathname.match(
        /\/upload\/(?:v\d+\/)?(.+)\.[a-zA-Z0-9]+$/,
      );
      return match?.[1] ?? null;
    } catch {
      return null;
    }
  }

  async destroyByUrl(url: string): Promise<void> {
    if (!this.enabled) return;
    const publicId = this.publicIdFromUrl(url);
    if (!publicId) return;
    await cloudinary.uploader.destroy(publicId, { resource_type: 'image' });
  }
}
