import { Injectable } from '@angular/core';

/**
 * Service for managing user preferences via localStorage
 *
 * Provides type-safe access to localStorage with proper serialization.
 */
/** Sidebar style: the book shelf with scope tabs, or the classic page list. */
export type NavigationLayout = 'shelf' | 'classic';

/** Character list views; `prompts` is the List view with each character's linked prompts. */
export type CharacterViewMode = 'grid' | 'list' | 'compact' | 'gallery' | 'prompts';

@Injectable({
  providedIn: 'root'
})
export class PreferencesService {
  getNavigationLayout(): NavigationLayout {
    return localStorage.getItem('navigationLayout') === 'classic' ? 'classic' : 'shelf';
  }

  setNavigationLayout(layout: NavigationLayout): void {
    localStorage.setItem('navigationLayout', layout);
  }

  /** Shelf layout: whether the chapter strip along the bottom is folded to a line. */
  getSagaStripCollapsed(): boolean {
    return localStorage.getItem('sagaStripCollapsed') === 'true';
  }

  setSagaStripCollapsed(collapsed: boolean): void {
    localStorage.setItem('sagaStripCollapsed', String(collapsed));
  }

  /** Shelf layout: whether the filter stays open at the right side. */
  getFilterPinned(): boolean {
    return localStorage.getItem('filterPinned') === 'true';
  }

  setFilterPinned(pinned: boolean): void {
    localStorage.setItem('filterPinned', String(pinned));
  }

  // Character list view preferences
  getViewMode(): CharacterViewMode {
    return (localStorage.getItem('characterViewMode') as any) || 'grid';
  }

  setViewMode(mode: CharacterViewMode): void {
    localStorage.setItem('characterViewMode', mode);
  }

  getColumns(): 1 | 2 {
    const saved = localStorage.getItem('characterColumns');
    return saved ? (parseInt(saved) as 1 | 2) : 2;
  }

  getSortBy(): 'name' | 'category' {
    return (localStorage.getItem('characterSortBy') as any) || 'name';
  }

  setSearchTerm(term: string): void {
    localStorage.setItem('characterSearchTerm', term);
  }

  getGalleryThumbnailSize(): 'big' | 'medium' | 'small' {
    return (localStorage.getItem('galleryThumbnailSize') as any) || 'big';
  }

  setGalleryThumbnailSize(size: 'big' | 'medium' | 'small'): void {
    localStorage.setItem('galleryThumbnailSize', size);
  }

  /** Book page: which side the plan outline sits on. */
  getPlanOutlineSide(): 'left' | 'right' {
    return localStorage.getItem('planOutlineSide') === 'right' ? 'right' : 'left';
  }

  getMapMarkerMode(): 'image' | 'icon' {
    return localStorage.getItem('mapMarkerMode') === 'icon' ? 'icon' : 'image';
  }

  setMapMarkerMode(mode: 'image' | 'icon'): void {
    localStorage.setItem('mapMarkerMode', mode);
  }

  getLocationDetailsSide(): 'left' | 'right' {
    return localStorage.getItem('locationDetailsSide') === 'left' ? 'left' : 'right';
  }

  setLocationDetailsSide(side: 'left' | 'right'): void {
    localStorage.setItem('locationDetailsSide', side);
  }

  setPlanOutlineSide(side: 'left' | 'right'): void {
    localStorage.setItem('planOutlineSide', side);
  }
}
