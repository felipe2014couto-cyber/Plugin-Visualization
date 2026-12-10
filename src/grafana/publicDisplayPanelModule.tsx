import '../polyfills';
import { PanelPlugin } from '@grafana/data';
import { PublicDisplayPreviewPanel } from './PublicDisplayPreviewPanel';
import type { NativeShareOptions } from './nativeShareDashboard';

export const plugin = new PanelPlugin<NativeShareOptions>(PublicDisplayPreviewPanel);
