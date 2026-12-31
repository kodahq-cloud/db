import React from 'react';
import type { IconType } from 'react-icons';
import {
  LuSparkles,
  LuCheck,
  LuCircleCheck,
  LuX,
  LuCode,
  LuBraces,
  LuFileText,
  LuMonitor,
  LuLaptop,
  LuTerminal,
  LuSmartphone,
  LuDownload,
  LuCircleAlert,
  LuChevronDown,
  LuUsers,
  LuInfo,
  LuKeyRound,
  LuGlobe,
  LuLogOut,
  LuBookOpen,
  LuExternalLink,
  LuPalette,
  LuUser,
  LuLoaderCircle,
  LuRefreshCw,
  LuRotateCcw,
  LuClock,
  LuSettings,
  LuArrowUpDown,
  LuTable,
  LuHash,
  LuUpload,
  LuShieldCheck,
  LuEye,
  LuEyeOff,
  LuTriangleAlert,
  LuAward,
} from 'react-icons/lu';

const ICON_MAP: Record<string, IconType> = {
  auto_awesome: LuSparkles,
  check: LuCheck,
  check_circle: LuCircleCheck,
  close: LuX,
  code: LuCode,
  computer: LuMonitor,
  data_object: LuBraces,
  description: LuFileText,
  desktop_windows: LuMonitor,
  download: LuDownload,
  error: LuCircleAlert,
  expand_more: LuChevronDown,
  group: LuUsers,
  info: LuInfo,
  key: LuKeyRound,
  language: LuGlobe,
  laptop_mac: LuLaptop,
  logout: LuLogOut,
  menu_book: LuBookOpen,
  open_in_new: LuExternalLink,
  palette: LuPalette,
  person: LuUser,
  progress_activity: LuLoaderCircle,
  refresh: LuRefreshCw,
  restart_alt: LuRotateCcw,
  schedule: LuClock,
  settings: LuSettings,
  smartphone: LuSmartphone,
  swap_vert: LuArrowUpDown,
  table_chart: LuTable,
  tag: LuHash,
  terminal: LuTerminal,
  upload: LuUpload,
  verified_user: LuShieldCheck,
  visibility: LuEye,
  visibility_off: LuEyeOff,
  warning: LuTriangleAlert,
  workspace_premium: LuAward,
};

interface MaterialIconProps {
  name: string;
  className?: string;
}

export const MaterialIcon: React.FC<MaterialIconProps> = ({ name, className = '' }) => {
  const Icon = ICON_MAP[name];
  if (!Icon) return null;
  return (
    <Icon
      size="1em"
      aria-hidden="true"
      className={`inline-block shrink-0 ${className}`.trim()}
    />
  );
};
