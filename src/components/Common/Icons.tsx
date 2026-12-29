import type { FC } from 'react';
import { HugeiconsIcon, type HugeiconsProps, type IconSvgElement } from '@hugeicons/react';
import {
  Add01Icon,
  Alert02Icon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignHorizontalCenterIcon,
  AlignHorizontalSpaceAroundIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  AlignVerticalCenterIcon,
  AlignVerticalSpaceAroundIcon,
  ArrowDown02Icon,
  ArrowLeft02Icon,
  ArrowLeftRightIcon,
  ArrowUp02Icon,
  Bookmark02Icon,
  BookOpen02Icon,
  BulbIcon,
  Cancel01Icon,
  CheckListIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardPasteIcon,
  CodeIcon,
  CommandIcon,
  Copy01Icon,
  CopyPlusIcon,
  CornerDownLeftIcon,
  CornerDownRightIcon,
  CornerUpRightIcon,
  CropIcon,
  Delete02Icon,
  Download01Icon,
  DragDropVerticalIcon,
  Eraser01Icon,
  ExternalLinkIcon,
  File02Icon,
  FileAddIcon,
  FileCodeIcon,
  FileTextIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderOpenIcon,
  FolderTransferIcon,
  GraduationCapIcon,
  GoogleDriveIcon,
  GripHorizontalIcon,
  GroupItemsIcon,
  HandGrabIcon,
  Heading01Icon,
  Heading02Icon,
  Heading03Icon,
  HighlighterIcon,
  Image01Icon,
  ImportIcon,
  InformationCircleIcon,
  KeyRoundIcon,
  Layers01Icon,
  LeftToRightBlockQuoteIcon,
  LeftToRightListBulletIcon,
  LeftToRightListNumberIcon,
  Link01Icon,
  Loading03Icon,
  Logout01Icon,
  Maximize02Icon,
  Microphone,
  Minimize02Icon,
  MinusSignIcon,
  Moon02Icon,
  MoreHorizontalIcon,
  MousePointer01Icon,
  MusicNote01Icon,
  Notebook02Icon,
  NotebookPenIcon,
  PaletteIcon,
  PaperclipIcon,
  PauseIcon,
  PencilEdit02Icon,
  PinIcon,
  PlayIcon,
  PlaySquareIcon,
  RotateCcwIcon,
  RotateCwIcon,
  ScissorsIcon,
  Search01Icon,
  Settings01Icon,
  Settings02Icon,
  SidebarLeftIcon,
  SidebarRightIcon,
  SigmaIcon,
  SlidersHorizontalIcon,
  SourceCodeSquareIcon,
  SparklesIcon,
  SplineIcon,
  SquareIcon,
  SquareLock02Icon,
  SquarePenIcon,
  SquareUnlock02Icon,
  StarIcon,
  StopIcon,
  Sun02Icon,
  Table02Icon,
  Tag01Icon,
  TextBoldIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextSubscriptIcon,
  TextSuperscriptIcon,
  TextUnderlineIcon,
  Tick02Icon,
  TypeIcon,
  UnfoldMoreIcon,
  UngroupItemsIcon,
  Unlink02Icon,
} from '@hugeicons/core-free-icons';

export type AppIconProps = Omit<HugeiconsProps, 'icon'>;
export type AppIconComponent = FC<AppIconProps>;

function createHugeIcon(icon: IconSvgElement, displayName: string): AppIconComponent {
  const IconComponent: AppIconComponent = ({ strokeWidth = 1.75, ...props }) => (
    <HugeiconsIcon icon={icon} strokeWidth={strokeWidth} {...props} />
  );
  IconComponent.displayName = displayName;
  return IconComponent;
}

export const AlertTriangle = createHugeIcon(Alert02Icon, 'AlertTriangle');
export const AlignCenterHorizontal = createHugeIcon(AlignHorizontalCenterIcon, 'AlignCenterHorizontal');
export const AlignCenterVertical = createHugeIcon(AlignVerticalCenterIcon, 'AlignCenterVertical');
export const AlignEndHorizontal = createHugeIcon(AlignEndHorizontalIcon, 'AlignEndHorizontal');
export const AlignEndVertical = createHugeIcon(AlignEndVerticalIcon, 'AlignEndVertical');
export const AlignHorizontalSpaceAround = createHugeIcon(AlignHorizontalSpaceAroundIcon, 'AlignHorizontalSpaceAround');
export const AlignStartHorizontal = createHugeIcon(AlignStartHorizontalIcon, 'AlignStartHorizontal');
export const AlignStartVertical = createHugeIcon(AlignStartVerticalIcon, 'AlignStartVertical');
export const AlignVerticalSpaceAround = createHugeIcon(AlignVerticalSpaceAroundIcon, 'AlignVerticalSpaceAround');
export const ArrowDown = createHugeIcon(ArrowDown02Icon, 'ArrowDown');
export const ArrowLeft = createHugeIcon(ArrowLeft02Icon, 'ArrowLeft');
export const ArrowLeftRight = createHugeIcon(ArrowLeftRightIcon, 'ArrowLeftRight');
export const ArrowUp = createHugeIcon(ArrowUp02Icon, 'ArrowUp');
export const Bold = createHugeIcon(TextBoldIcon, 'Bold');
export const BookOpen = createHugeIcon(BookOpen02Icon, 'BookOpen');
export const Bookmark = createHugeIcon(Bookmark02Icon, 'Bookmark');
export const Lightbulb = createHugeIcon(BulbIcon, 'Lightbulb');
export const Check = createHugeIcon(Tick02Icon, 'Check');
export const ChevronDown = createHugeIcon(ChevronDownIcon, 'ChevronDown');
export const ChevronLeft = createHugeIcon(ChevronLeftIcon, 'ChevronLeft');
export const ChevronRight = createHugeIcon(ChevronRightIcon, 'ChevronRight');
export const ChevronsUpDown = createHugeIcon(UnfoldMoreIcon, 'ChevronsUpDown');
export const ClipboardPaste = createHugeIcon(ClipboardPasteIcon, 'ClipboardPaste');
export const Code = createHugeIcon(CodeIcon, 'Code');
export const Command = createHugeIcon(CommandIcon, 'Command');
export const Copy = createHugeIcon(Copy01Icon, 'Copy');
export const CopyPlus = createHugeIcon(CopyPlusIcon, 'CopyPlus');
export const CornerDownLeft = createHugeIcon(CornerDownLeftIcon, 'CornerDownLeft');
export const CornerDownRight = createHugeIcon(CornerDownRightIcon, 'CornerDownRight');
export const CornerUpRight = createHugeIcon(CornerUpRightIcon, 'CornerUpRight');
export const Crop = createHugeIcon(CropIcon, 'Crop');
export const Download = createHugeIcon(Download01Icon, 'Download');
export const GripVertical = createHugeIcon(DragDropVerticalIcon, 'GripVertical');
export const Eraser = createHugeIcon(Eraser01Icon, 'Eraser');
export const ExternalLink = createHugeIcon(ExternalLinkIcon, 'ExternalLink');
export const FilePlus2 = createHugeIcon(FileAddIcon, 'FilePlus2');
export const FileCode = createHugeIcon(FileCodeIcon, 'FileCode');
export const FileMarkdown = createHugeIcon(FileTextIcon, 'FileMarkdown');
export const FileText = createHugeIcon(File02Icon, 'FileText');
export const Folder = createHugeIcon(Folder01Icon, 'Folder');
export const FolderInput = createHugeIcon(FolderTransferIcon, 'FolderInput');
export const FolderOpen = createHugeIcon(FolderOpenIcon, 'FolderOpen');
export const FolderPlus = createHugeIcon(FolderAddIcon, 'FolderPlus');
export const GraduationCap = createHugeIcon(GraduationCapIcon, 'GraduationCap');
export const GripHorizontal = createHugeIcon(GripHorizontalIcon, 'GripHorizontal');
export const Group = createHugeIcon(GroupItemsIcon, 'Group');
export const Hand = createHugeIcon(HandGrabIcon, 'Hand');
export const Heading1 = createHugeIcon(Heading01Icon, 'Heading1');
export const Heading2 = createHugeIcon(Heading02Icon, 'Heading2');
export const Heading3 = createHugeIcon(Heading03Icon, 'Heading3');
export const Highlighter = createHugeIcon(HighlighterIcon, 'Highlighter');
export const GoogleDrive = createHugeIcon(GoogleDriveIcon, 'GoogleDrive');
export const ImageIcon = createHugeIcon(Image01Icon, 'ImageIcon');
export const Import = createHugeIcon(ImportIcon, 'Import');
export const Info = createHugeIcon(InformationCircleIcon, 'Info');
export const Italic = createHugeIcon(TextItalicIcon, 'Italic');
export const KeyRound = createHugeIcon(KeyRoundIcon, 'KeyRound');
export const Layers = createHugeIcon(Layers01Icon, 'Layers');
export const Link2 = createHugeIcon(Link01Icon, 'Link2');
export const List = createHugeIcon(LeftToRightListBulletIcon, 'List');
export const ListChecks = createHugeIcon(CheckListIcon, 'ListChecks');
export const ListOrdered = createHugeIcon(LeftToRightListNumberIcon, 'ListOrdered');
export const Loader2 = createHugeIcon(Loading03Icon, 'Loader2');
export const Lock = createHugeIcon(SquareLock02Icon, 'Lock');
export const LogOut = createHugeIcon(Logout01Icon, 'LogOut');
export const Maximize2 = createHugeIcon(Maximize02Icon, 'Maximize2');
export const MicrophoneIcon = createHugeIcon(Microphone, 'Microphone');
export const Minimize2 = createHugeIcon(Minimize02Icon, 'Minimize2');
export const Minus = createHugeIcon(MinusSignIcon, 'Minus');
export const Moon = createHugeIcon(Moon02Icon, 'Moon');
export const MoreHorizontal = createHugeIcon(MoreHorizontalIcon, 'MoreHorizontal');
export const MousePointer2 = createHugeIcon(MousePointer01Icon, 'MousePointer2');
export const MusicNote01 = createHugeIcon(MusicNote01Icon, 'MusicNote01');
export const Notebook = createHugeIcon(Notebook02Icon, 'Notebook');
export const NotebookPen = createHugeIcon(NotebookPenIcon, 'NotebookPen');
export const Palette = createHugeIcon(PaletteIcon, 'Palette');
export const PanelLeft = createHugeIcon(SidebarLeftIcon, 'PanelLeft');
export const PanelRight = createHugeIcon(SidebarRightIcon, 'PanelRight');
export const Paperclip = createHugeIcon(PaperclipIcon, 'Paperclip');
export const Pause = createHugeIcon(PauseIcon, 'Pause');
export const Pencil = createHugeIcon(PencilEdit02Icon, 'Pencil');
export const Pin = createHugeIcon(PinIcon, 'Pin');
export const Play = createHugeIcon(PlayIcon, 'Play');
export const PlaySquare = createHugeIcon(PlaySquareIcon, 'PlaySquare');
export const Plus = createHugeIcon(Add01Icon, 'Plus');
export const Quote = createHugeIcon(LeftToRightBlockQuoteIcon, 'Quote');
export const RotateCcw = createHugeIcon(RotateCcwIcon, 'RotateCcw');
export const RotateCw = createHugeIcon(RotateCwIcon, 'RotateCw');
export const Scissors = createHugeIcon(ScissorsIcon, 'Scissors');
export const Search = createHugeIcon(Search01Icon, 'Search');
export const Settings = createHugeIcon(Settings01Icon, 'Settings');
export const Settings2 = createHugeIcon(Settings02Icon, 'Settings2');
export const Sigma = createHugeIcon(SigmaIcon, 'Sigma');
export const SlidersHorizontal = createHugeIcon(SlidersHorizontalIcon, 'SlidersHorizontal');
export const Sparkles = createHugeIcon(SparklesIcon, 'Sparkles');
export const Spline = createHugeIcon(SplineIcon, 'Spline');
export const Square = createHugeIcon(SquareIcon, 'Square');
export const SquareCode = createHugeIcon(SourceCodeSquareIcon, 'SquareCode');
export const SquarePen = createHugeIcon(SquarePenIcon, 'SquarePen');
export const Star = createHugeIcon(StarIcon, 'Star');
export const Stop = createHugeIcon(StopIcon, 'Stop');
export const Strikethrough = createHugeIcon(TextStrikethroughIcon, 'Strikethrough');
export const Subscript = createHugeIcon(TextSubscriptIcon, 'Subscript');
export const Superscript = createHugeIcon(TextSuperscriptIcon, 'Superscript');
export const Sun = createHugeIcon(Sun02Icon, 'Sun');
export const Table = createHugeIcon(Table02Icon, 'Table');
export const Tag = createHugeIcon(Tag01Icon, 'Tag');
export const Trash2 = createHugeIcon(Delete02Icon, 'Trash2');
export const Type = createHugeIcon(TypeIcon, 'Type');
export const Underline = createHugeIcon(TextUnderlineIcon, 'Underline');
export const Ungroup = createHugeIcon(UngroupItemsIcon, 'Ungroup');
export const Unlink2 = createHugeIcon(Unlink02Icon, 'Unlink2');
export const Unlock = createHugeIcon(SquareUnlock02Icon, 'Unlock');
export const X = createHugeIcon(Cancel01Icon, 'X');
