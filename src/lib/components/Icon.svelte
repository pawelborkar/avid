<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import CircleExclamationPoint from '@lucide/svelte/icons/circle-exclamation-point';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import Film from '@lucide/svelte/icons/film';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import Keyboard from '@lucide/svelte/icons/keyboard';
  import Link2 from '@lucide/svelte/icons/link-2';
  import ListVideo from '@lucide/svelte/icons/list-video';
  import Lock from '@lucide/svelte/icons/lock';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Pause from '@lucide/svelte/icons/pause';
  import PenLine from '@lucide/svelte/icons/pen-line';
  import PictureInPicture2 from '@lucide/svelte/icons/picture-in-picture-2';
  import Play from '@lucide/svelte/icons/play';
  import Plus from '@lucide/svelte/icons/plus';
  import RectangleHorizontal from '@lucide/svelte/icons/rectangle-horizontal';
  import Repeat from '@lucide/svelte/icons/repeat';
  import Repeat1 from '@lucide/svelte/icons/repeat-1';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import Shuffle from '@lucide/svelte/icons/shuffle';
  import SkipBack from '@lucide/svelte/icons/skip-back';
  import SkipForward from '@lucide/svelte/icons/skip-forward';
  import SlidersVertical from '@lucide/svelte/icons/sliders-vertical';
  import Trash from '@lucide/svelte/icons/trash';
  import Upload from '@lucide/svelte/icons/upload';
  import Volume2 from '@lucide/svelte/icons/volume-2';
  import VolumeX from '@lucide/svelte/icons/volume-x';
  import X from '@lucide/svelte/icons/x';

  export type IconName =
    | 'brand'
    | 'youtube'
    | 'folder-plus'
    | 'plus'
    | 'sliders'
    | 'keyboard'
    | 'play'
    | 'pause'
    | 'volume'
    | 'volume-muted'
    | 'settings'
    | 'theater'
    | 'pip'
    | 'fullscreen'
    | 'exit-fullscreen'
    | 'shuffle'
    | 'prev'
    | 'next'
    | 'repeat'
    | 'repeat-one'
    | 'search'
    | 'x'
    | 'grip'
    | 'film'
    | 'edit'
    | 'trash'
    | 'upload'
    | 'lock'
    | 'alert'
    | 'external'
    | 'panel-left'
    | 'panel-right'
    | 'playlist'
    | 'link'
    | 'key'
    | 'eye'
    | 'eye-off'
    | 'check'
    | 'chevron-down';

  let { name, size = 16 }: { name: IconName; size?: number } = $props();
</script>

{#if name === 'youtube'}
  <!-- Lucide v1+ no longer ships brand icons -->
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M21.58 7.19a2.75 2.75 0 0 0-1.94-1.95C17.93 4.78 12 4.78 12 4.78s-5.93 0-7.64.46A2.75 2.75 0 0 0 2.42 7.2 28.8 28.8 0 0 0 2 12a28.8 28.8 0 0 0 .42 4.81 2.75 2.75 0 0 0 1.94 1.95c1.71.46 7.64.46 7.64.46s5.93 0 7.64-.46a2.75 2.75 0 0 0 1.94-1.95A28.8 28.8 0 0 0 22 12a28.8 28.8 0 0 0-.42-4.81ZM10 15.1V8.9l5.2 3.1-5.2 3.1Z" />
  </svg>
{:else if name === 'brand' || name === 'film'}
  <Film {size} strokeWidth={1.85} aria-hidden="true" />
{:else if name === 'folder-plus'}
  <FolderPlus {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'plus'}
  <Plus {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'sliders'}
  <SlidersVertical {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'keyboard'}
  <Keyboard {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'play'}
  <Play {size} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'pause'}
  <Pause {size} fill="currentColor" strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'volume'}
  <Volume2 {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'volume-muted'}
  <VolumeX {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'settings'}
  <Settings {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'theater'}
  <RectangleHorizontal {size} strokeWidth={1.9} aria-hidden="true" />
{:else if name === 'pip'}
  <PictureInPicture2 {size} strokeWidth={1.9} aria-hidden="true" />
{:else if name === 'fullscreen'}
  <Maximize2 {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'exit-fullscreen'}
  <Minimize2 {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'shuffle'}
  <Shuffle {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'prev'}
  <SkipBack {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'next'}
  <SkipForward {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'repeat'}
  <Repeat {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'repeat-one'}
  <Repeat1 {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'search'}
  <Search {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'x'}
  <X {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'grip'}
  <GripVertical {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'edit'}
  <PenLine {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'trash'}
  <Trash {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'upload'}
  <Upload {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'lock'}
  <Lock {size} strokeWidth={1.9} aria-hidden="true" />
{:else if name === 'alert'}
  <CircleExclamationPoint {size} strokeWidth={1.9} aria-hidden="true" />
{:else if name === 'external'}
  <ExternalLink {size} strokeWidth={2} aria-hidden="true" />
{:else if name === 'panel-left'}
  <PanelLeft {size} strokeWidth={1.9} aria-hidden="true" />
{:else if name === 'panel-right'}
  <PanelRight {size} strokeWidth={1.9} aria-hidden="true" />
{:else if name === 'playlist'}
  <ListVideo {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'link'}
  <Link2 {size} strokeWidth={1.9} aria-hidden="true" />
{:else if name === 'key'}
  <KeyRound {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'eye'}
  <Eye {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'eye-off'}
  <EyeOff {size} strokeWidth={1.8} aria-hidden="true" />
{:else if name === 'check'}
  <Check {size} strokeWidth={2.2} aria-hidden="true" />
{:else if name === 'chevron-down'}
  <ChevronDown {size} strokeWidth={2} aria-hidden="true" />
{/if}
