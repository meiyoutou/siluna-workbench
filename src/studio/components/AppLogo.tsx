import React, { useEffect, useState } from 'react';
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
  const transparentBg = useStore((s) => Boolean(s.settings.appIconTransparentBg));
  const [, setIconEpoch] = useState(0);

  useEffect(() => {
    const onIconChanged = () => setIconEpoch((v) => v + 1);
    window.addEventListener('siluna:app-icon-changed', onIconChanged);
    return () => window.removeEventListener('siluna:app-icon-changed', onIconChanged);
  }, []);

  const preset = getAppIconPreset(iconId ?? storeAppIcon);

  const contrastFilterClass = transparentBg
    ? ''
    : preset.id === 'ivory'
      ? 'rounded-[22%] bg-[#12151E] p-[2px] ring-1 ring-white/15'
      : preset.id === 'black' || preset.id === 'ink-nest'
        ? 'rounded-[22%] bg-[#F6F5F1] p-[2px] ring-1 ring-black/10'
        : preset.id === 'indigo' || preset.id === 'ink-moon'
          ? 'rounded-[22%] bg-[#F2F6FA] dark:bg-[#131C2B] p-[2px] ring-1 ring-[#335882]/25'
          : preset.id === 'oracle-moon-ios' || preset.group === 'custom'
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
      data-transparent-bg={transparentBg ? 'true' : 'false'}
      className={`select-none shrink-0 object-contain ${contrastFilterClass} ${className}`.trim()}
    />
  );
};

