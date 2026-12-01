import React from 'react';
import { type AppIconId, getAppIconPreset } from '../../lib/appIcons';
import { useStore } from '../../store';

interface AppLogoProps {
  className?: string;
  size?: number;
  variant?: 'auto' | 'mobile' | 'desktop';
  iconId?: AppIconId;
}

/**
 * 月帛 (Siluna) 品牌图标（支持「设置 -> 外观」中自由切换水墨四色与历代软件历史图标，默认古印朱砂红）：
 */
export const AppLogo: React.FC<AppLogoProps> = ({
  className = 'w-4 h-4',
  size = 16,
  iconId,
}) => {
  const storeAppIcon = useStore((s) => s.settings.appIcon);
  const preset = getAppIconPreset(iconId ?? storeAppIcon);

  const contrastFilterClass =
    preset.id === 'ivory'
      ? 'drop-shadow-[0_1px_2.5px_rgba(15,23,42,0.55)] dark:drop-shadow-none'
      : preset.id === 'black'
        ? 'dark:drop-shadow-[0_0_4px_rgba(255,253,247,0.55)]'
        : preset.id === 'indigo'
          ? 'dark:drop-shadow-[0_0_4px_rgba(148,190,255,0.45)]'
          : preset.id === 'oracle-moon-ios'
            ? 'rounded-[22%]'
            : '';

  return (
    <img
      src={preset.src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-app-logo={preset.id}
      className={`select-none shrink-0 object-contain ${contrastFilterClass} ${className}`.trim()}
    />
  );
};

