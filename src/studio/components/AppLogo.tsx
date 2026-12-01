import React from 'react';
import { isMobile } from '../../lib/platform';

interface AppLogoProps {
  className?: string;
  size?: number;
  variant?: 'auto' | 'mobile' | 'desktop';
}

/**
 * 月帛 (Siluna) 品牌图标（甲骨文「月」）：
 * - 手机端（mobile）：使用满幅版（apple-touch-icon.png）
 * - 电脑平板 / 桌面端（desktop）：使用内收超椭圆版（pwa-192.png）
 */
export const AppLogo: React.FC<AppLogoProps> = ({
  className = 'w-4 h-4',
  size = 16,
  variant = 'auto',
}) => {
  const useMobileFullBleed =
    variant === 'mobile' ? true : variant === 'desktop' ? false : isMobile;
  const src = useMobileFullBleed ? './apple-touch-icon.png' : './pwa-192.png';
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`select-none shrink-0 object-contain ${
        useMobileFullBleed ? 'rounded-[22%]' : ''
      } ${className}`}
    />
  );
};
