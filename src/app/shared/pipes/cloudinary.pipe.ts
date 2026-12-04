import { Pipe, PipeTransform } from '@angular/core';
import { cloudinaryUrl, CloudinarySize } from '../utils/cloudinary.util';

@Pipe({ name: 'cloudinary', standalone: true })
export class CloudinaryPipe implements PipeTransform {
  transform(url: string, size: CloudinarySize): string {
    return cloudinaryUrl(url, size);
  }
}
