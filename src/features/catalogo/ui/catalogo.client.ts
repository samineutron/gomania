/**
 * ============================================================================
 * QUÉ HACE:
 * Controlador de cliente (TypeScript nativo) para `<CatalogoSection />` (Fase 2):
 * - Buscador instantáneo y chips jerárquicos (`Todos / Gomitas / Maní` + subfiltros).
 * - En modo **Bolsitas 80 g**: muestra selector rápido `− [qty] +` en cada tarjeta
 *   disponible para armar múltiples sabores de una sola vez.
 * - En modo **Mix Grande**: permite agregar y quitar sabores directo desde la card.
 * - Micro-ficha rápida accesible (`data-cat-detail-modal`) con foto real del dulce,
 *   perfil sensorial (Dulzor/Acidez/Crocantez) y nota de alérgenos.
 *
 * CON QUÉ MÓDULO CONECTA:
 * - Usa `catalogoService` y funciones puras desde `../index` y `../logic/catalogo-filter`.
 * - Se comunica vía `eventBus` (`catalogo:saborSeleccionado`, `catalogo:quitarSabor`,
 *   `catalogo:cantidad80gCambiada`, `mix:contextoActualizado`).
 * ============================================================================
 */
import type {
  CatalogFilterDTO,
  ProductDTO,
  ProductType,
} from '../../../contracts/catalogo.contract';
import type { MixContextDTO } from '../../../contracts/mix-builder.contract';
import { eventBus } from '../../../shared/event-bus';
import { burstButtonConfetti } from '../../../shared/motion-fx';
import { catalogoService } from '../index';
import {
  CATEGORY_LABELS,
  MIN_BAG_GRAMS,
  TYPE_LABELS,
  evaluateProductAvailability,
  getAvailableCategoriesForType,
  isProductCompatibleWithMix,
  sanitizeFilterForType,
} from '../logic/catalogo-filter';

const SKELETON_COUNT = 6;

const FALLBACK_STICKER_SVG =
  'data:image/svg+xml;charset=UTF-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" fill="none">' +
      '<circle cx="80" cy="76" r="46" fill="#FFFFFF" fill-opacity="0.92"/>' +
      '<circle cx="80" cy="76" r="34" fill="#F95377" opacity="0.16"/>' +
      '<text x="80" y="85" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="26" fill="#C2224B">A</text>' +
      '<text x="80" y="138" text-anchor="middle" font-family="sans-serif" font-weight="600" font-size="11" fill="#5C5266">Foto en camino</text>' +
    '</svg>'
  );

interface CatalogoUIState {
  allProducts: ProductDTO[];
  filter: CatalogFilterDTO;
  mixContext: MixContextDTO | null;
  hideIncompatible: boolean;
  isLoading: boolean;
  errorMessage: string | null;
  activeDetailProduct: ProductDTO | null;
}

function getSensoryProfile(product: ProductDTO): {
  dulzor: number;
  acidez: number;
  crocantez: number;
  allergens: string;
} {
  if (product.tipo === 'mani' && product.categoria === 'salado') {
    return {
      dulzor: 15,
      acidez: 10,
      crocantez: 95,
      allergens:
        'Alérgenos: contiene maní. Elaborado en líneas que pueden procesar soya, gluten y otros frutos secos.',
    };
  }
  if (product.tipo === 'mani') {
    return {
      dulzor: 85,
      acidez: 15,
      crocantez: 90,
      allergens:
        'Alérgenos: contiene maní. Puede contener trazas de soya, leche y gluten.',
    };
  }
  if (product.categoria === 'acido') {
    return {
      dulzor: 55,
      acidez: 92,
      crocantez: 20,
      allergens:
        'Alérgenos: gomita de textura blanda con cobertura ácida. Puede contener trazas de gluten y maní.',
    };
  }
  return {
    dulzor: 88,
    acidez: 25,
    crocantez: 15,
    allergens:
      'Alérgenos: gomita frutal blanda. Puede contener trazas de gluten y maní.',
  };
}

function createStepperIconSvg(kind: 'plus' | 'minus'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', kind === 'plus' ? 'M12 6v12M6 12h12' : 'M6 12h12');
  svg.appendChild(path);
  return svg;
}

function createInfoIconSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '9');
  const line = document.createElementNS(ns, 'path');
  line.setAttribute('d', 'M12 16v-4M12 8h.01');
  svg.append(circle, line);
  return svg;
}

export function initCatalogoSection(): void {
  const root = document.getElementById('catalogo-module');
  if (!root || root.dataset.initialized === 'true') return;
  root.dataset.initialized = 'true';

  const searchInput = root.querySelector<HTMLInputElement>('[data-cat-search]');
  const clearSearchBtn = root.querySelector<HTMLButtonElement>('[data-cat-clear-search]');
  const typeChipsContainer = root.querySelector<HTMLElement>('[data-cat-type-chips]');
  const categoryChipsContainer = root.querySelector<HTMLElement>('[data-cat-category-chips]');
  const mixBannerEl = root.querySelector<HTMLElement>('[data-cat-mix-banner]');
  const mixSummaryEl = root.querySelector<HTMLElement>('[data-cat-mix-summary]');
  const hideWrapEl = root.querySelector<HTMLElement>('[data-cat-hide-wrap]');
  const hideIncompatibleInput = root.querySelector<HTMLInputElement>('[data-cat-hide-incompatible]');
  const resultsCountEl = root.querySelector<HTMLElement>('[data-cat-count]');

  const errorBox = root.querySelector<HTMLElement>('[data-cat-error]');
  const errorTextEl = root.querySelector<HTMLElement>('[data-cat-error-text]');
  const retryBtn = root.querySelector<HTMLButtonElement>('[data-cat-retry]');
  const loadingGrid = root.querySelector<HTMLElement>('[data-cat-loading]');
  const productsGrid = root.querySelector<HTMLElement>('[data-cat-grid]');
  const companionCard = root.querySelector<HTMLElement>('[data-cat-companion]');
  const companionResetBtn = root.querySelector<HTMLButtonElement>('[data-cat-companion-reset]');
  const emptyBox = root.querySelector<HTMLElement>('[data-cat-empty]');
  const resetFiltersBtn = root.querySelector<HTMLButtonElement>('[data-cat-reset-filters]');

  // Micro-ficha rápida de sabor
  const detailModal = root.querySelector<HTMLElement>('[data-cat-detail-modal]');
  const detailOverlay = root.querySelector<HTMLElement>('[data-cat-detail-overlay]');
  const detailClose = root.querySelector<HTMLButtonElement>('[data-cat-detail-close]');
  const detailPhoto = root.querySelector<HTMLImageElement>('[data-cat-detail-photo]');
  const detailSticker = root.querySelector<HTMLImageElement>('[data-cat-detail-sticker]');
  const detailBadges = root.querySelector<HTMLElement>('[data-cat-detail-badges]');
  const detailTitle = root.querySelector<HTMLElement>('[data-cat-detail-title]');
  const detailStatus = root.querySelector<HTMLElement>('[data-cat-detail-status]');
  const detailMeters = root.querySelector<HTMLElement>('[data-cat-detail-meters]');
  const detailAllergens = root.querySelector<HTMLElement>('[data-cat-detail-allergens]');
  const detailAction = root.querySelector<HTMLButtonElement>('[data-cat-detail-action]');

  if (
    !searchInput ||
    !typeChipsContainer ||
    !categoryChipsContainer ||
    !loadingGrid ||
    !productsGrid ||
    !emptyBox
  ) {
    return;
  }

  const state: CatalogoUIState = {
    allProducts: [],
    filter: { query: '', tipo: 'todos', categoria: 'todas' },
    mixContext: null,
    hideIncompatible: false,
    isLoading: true,
    errorMessage: null,
    activeDetailProduct: null,
  };
  let shouldAnimateGrid = true;
  let lastModalOpener: HTMLElement | null = null;

  function isQuick80gMode(): boolean {
    return (
      state.mixContext?.mode === 'individual-80g' &&
      state.mixContext.quickQuantities !== undefined
    );
  }

  function renderSkeletons(): void {
    if (!loadingGrid) return;
    loadingGrid.innerHTML = '';
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < SKELETON_COUNT; i++) {
      const card = document.createElement('div');
      card.className = 'gm-cat-skeleton';
      card.setAttribute('aria-hidden', 'true');
      card.innerHTML =
        '<div class="gm-cat-skeleton-img"></div>' +
        '<div class="gm-cat-skeleton-line gm-cat-skeleton-line--short"></div>' +
        '<div class="gm-cat-skeleton-line"></div>' +
        '<div class="gm-cat-skeleton-btn"></div>';
      fragment.appendChild(card);
    }
    loadingGrid.appendChild(fragment);
  }

  function renderTypeChips(): void {
    if (!typeChipsContainer) return;
    const types: Array<ProductType | 'todos'> = ['todos', 'gomita', 'mani'];
    typeChipsContainer.innerHTML = '';

    for (const tipo of types) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = state.filter.tipo === tipo;
      btn.className = isActive ? 'gm-cat-chip gm-cat-chip--active' : 'gm-cat-chip';
      btn.setAttribute('aria-pressed', String(isActive));
      btn.textContent = TYPE_LABELS[tipo];
      btn.addEventListener('click', () => {
        state.filter = sanitizeFilterForType({ ...state.filter, tipo });
        shouldAnimateGrid = true;
        renderTypeChips();
        renderCategoryChips();
        renderProducts();
      });
      typeChipsContainer.appendChild(btn);
    }
  }

  function renderCategoryChips(): void {
    if (!categoryChipsContainer) return;
    const available = getAvailableCategoriesForType(state.filter.tipo);
    categoryChipsContainer.innerHTML = '';

    for (const cat of available) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = state.filter.categoria === cat;
      btn.className = isActive ? 'gm-cat-subchip gm-cat-subchip--active' : 'gm-cat-subchip';
      btn.setAttribute('aria-pressed', String(isActive));

      let label = CATEGORY_LABELS[cat];
      if (cat === 'todas') {
        label = state.filter.tipo === 'mani' ? 'Todos' : 'Todas';
      } else if (state.filter.tipo === 'gomita') {
        if (cat === 'dulce') label = 'Dulces';
        if (cat === 'acido') label = 'Ácidas';
      }

      btn.textContent = label;
      btn.addEventListener('click', () => {
        state.filter = { ...state.filter, categoria: cat };
        shouldAnimateGrid = true;
        renderCategoryChips();
        renderProducts();
      });
      categoryChipsContainer.appendChild(btn);
    }
  }

  function renderMixBanner(): void {
    if (!mixBannerEl || !mixSummaryEl) return;
    const ctx = state.mixContext;

    if (!ctx || isQuick80gMode()) {
      mixBannerEl.hidden = true;
      return;
    }

    const parts: string[] = [];
    if (ctx.tier) parts.push(`Armando bolsa ${ctx.tier.label}`);
    if (ctx.profile === 'dulce-acido') {
      parts.push('Mix Dulce / Ácido (salados bloqueados)');
    } else if (ctx.profile === 'salado') {
      parts.push('Mix Salado (dulces y ácidos bloqueados)');
    }
    if (ctx.tier) {
      parts.push(`${ctx.selectedIds.length}/${ctx.tier.maxFlavors} sabores`);
    }

    mixSummaryEl.textContent = parts.join(' · ');
    if (hideWrapEl) {
      hideWrapEl.hidden = ctx.profile !== 'dulce-acido' && ctx.profile !== 'salado';
    }
    mixBannerEl.hidden = false;
  }

  function openFlavorDetail(product: ProductDTO): void {
    if (
      !detailModal ||
      !detailPhoto ||
      !detailSticker ||
      !detailBadges ||
      !detailTitle ||
      !detailStatus ||
      !detailMeters ||
      !detailAllergens ||
      !detailAction
    ) {
      return;
    }

    state.activeDetailProduct = product;
    const sensory = getSensoryProfile(product);
    const evalState = evaluateProductAvailability(product, state.mixContext);

    detailPhoto.src = product.imgProducto || product.imgCalcomania || FALLBACK_STICKER_SVG;
    detailPhoto.alt = `Foto real de ${product.nombre}`;
    detailPhoto.onerror = () => {
      detailPhoto.onerror = null;
      detailPhoto.src = FALLBACK_STICKER_SVG;
    };

    detailSticker.src = product.imgCalcomania || FALLBACK_STICKER_SVG;
    detailSticker.alt = '';
    detailSticker.onerror = () => {
      detailSticker.onerror = null;
      detailSticker.src = FALLBACK_STICKER_SVG;
    };

    detailBadges.innerHTML = '';
    const tBadge = document.createElement('span');
    tBadge.className = 'gm-cat-badge gm-cat-badge--type';
    tBadge.dataset.type = product.tipo;
    tBadge.textContent = TYPE_LABELS[product.tipo];
    const cBadge = document.createElement('span');
    cBadge.className = `gm-cat-badge gm-cat-badge--${product.categoria}`;
    cBadge.textContent = CATEGORY_LABELS[product.categoria];
    detailBadges.append(tBadge, cBadge);

    detailTitle.textContent = product.nombre;
    detailStatus.textContent = evalState.stockText;

    detailMeters.innerHTML = '';
    const rows: Array<{ label: string; value: number; mod: string }> = [
      { label: 'Dulzor', value: sensory.dulzor, mod: '' },
      { label: 'Acidez', value: sensory.acidez, mod: 'gm-meter-fill--acid' },
      { label: 'Crocantez', value: sensory.crocantez, mod: 'gm-meter-fill--crunch' },
    ];
    for (const row of rows) {
      const wrap = document.createElement('div');
      wrap.className = 'gm-meter-row';
      const lbl = document.createElement('span');
      lbl.textContent = row.label;
      const track = document.createElement('div');
      track.className = 'gm-meter-track';
      const fill = document.createElement('div');
      fill.className = `gm-meter-fill ${row.mod}`;
      fill.style.width = `${row.value}%`;
      track.appendChild(fill);
      wrap.append(lbl, track);
      detailMeters.appendChild(wrap);
    }

    detailAllergens.textContent = sensory.allergens;

    if (isQuick80gMode()) {
      const available = product.activo && product.stockGramos >= MIN_BAG_GRAMS;
      detailAction.disabled = !available;
      detailAction.textContent = available ? '+ Sumar 1 bolsita (80 g · $1.000)' : 'Agotado';
    } else {
      detailAction.disabled = !evalState.canSelect;
      detailAction.textContent = evalState.buttonLabel;
    }

    lastModalOpener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    detailModal.classList.add('is-open');
    detailModal.setAttribute('aria-hidden', 'false');
    window.requestAnimationFrame(() => detailClose?.focus());
  }

  function closeFlavorDetail(): void {
    if (!detailModal) return;
    detailModal.classList.remove('is-open');
    detailModal.setAttribute('aria-hidden', 'true');
    state.activeDetailProduct = null;
    if (lastModalOpener && document.contains(lastModalOpener)) {
      lastModalOpener.focus();
      lastModalOpener = null;
    }
  }

  function createProductCard(product: ProductDTO): HTMLElement {
    const quickMode = isQuick80gMode();
    const quickQty = quickMode ? (state.mixContext?.quickQuantities?.[product.id] ?? 0) : 0;
    const evalState = evaluateProductAvailability(product, state.mixContext);

    const cardStatus = quickMode
      ? product.stockGramos < MIN_BAG_GRAMS
        ? 'agotado'
        : quickQty > 0
          ? 'seleccionado'
          : 'disponible'
      : evalState.status;

    const card = document.createElement('article');
    card.className = `gm-cat-card gm-cat-card--${cardStatus}`;
    card.dataset.productId = product.id;

    // 1. Media clickable -> abre micro-ficha de sabor
    const mediaWrap = document.createElement('div');
    mediaWrap.className = 'gm-cat-card-media';
    mediaWrap.dataset.category = product.categoria;
    mediaWrap.addEventListener('click', () => openFlavorDetail(product));

    const img = document.createElement('img');
    img.className = 'gm-cat-card-img';
    img.src = product.imgCalcomania || FALLBACK_STICKER_SVG;
    img.alt = `${product.nombre} (${TYPE_LABELS[product.tipo]} ${CATEGORY_LABELS[product.categoria]})`;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.width = 160;
    img.height = 160;
    img.onerror = () => {
      img.onerror = null;
      img.src = FALLBACK_STICKER_SVG;
    };
    mediaWrap.appendChild(img);

    const infoBtn = document.createElement('button');
    infoBtn.type = 'button';
    infoBtn.className = 'gm-cat-info-btn';
    infoBtn.setAttribute('aria-label', `Ver ficha y alérgenos de ${product.nombre}`);
    infoBtn.appendChild(createInfoIconSvg());
    infoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openFlavorDetail(product);
    });
    mediaWrap.appendChild(infoBtn);

    if (quickMode && quickQty > 0) {
      const pill = document.createElement('span');
      pill.className = 'gm-cat-status-pill gm-cat-status-pill--seleccionado gm-tabular-nums';
      pill.textContent = `${quickQty} en tu pedido`;
      mediaWrap.appendChild(pill);
    } else if (!quickMode && evalState.reasonBadge) {
      const pill = document.createElement('span');
      pill.className = `gm-cat-status-pill gm-cat-status-pill--${evalState.status}`;
      pill.textContent =
        evalState.status === 'seleccionado'
          ? 'En tu mix'
          : evalState.status === 'agotado'
            ? 'Agotado'
            : evalState.status === 'incompatible'
              ? 'No mezclable'
              : evalState.status === 'stock-insuficiente'
                ? 'Poco stock'
                : 'Cupo lleno';
      mediaWrap.appendChild(pill);
    } else if (quickMode && product.stockGramos < MIN_BAG_GRAMS) {
      const pill = document.createElement('span');
      pill.className = 'gm-cat-status-pill gm-cat-status-pill--agotado';
      pill.textContent = 'Agotado';
      mediaWrap.appendChild(pill);
    }

    // 2. Cuerpo textual
    const body = document.createElement('div');
    body.className = 'gm-cat-card-body';

    const badgesRow = document.createElement('div');
    badgesRow.className = 'gm-cat-badges';

    const typeBadge = document.createElement('span');
    typeBadge.className = 'gm-cat-badge gm-cat-badge--type';
    typeBadge.dataset.type = product.tipo;
    typeBadge.textContent = TYPE_LABELS[product.tipo];

    const catBadge = document.createElement('span');
    catBadge.className = `gm-cat-badge gm-cat-badge--${product.categoria}`;
    catBadge.textContent = CATEGORY_LABELS[product.categoria];

    badgesRow.append(typeBadge, catBadge);

    const title = document.createElement('h4');
    title.className = 'gm-cat-card-title';
    title.textContent = product.nombre;

    const stockEl = document.createElement('p');
    stockEl.className =
      evalState.status === 'agotado'
        ? 'gm-cat-stock gm-cat-stock--empty'
        : evalState.isLowStock
          ? 'gm-cat-stock gm-cat-stock--low'
          : 'gm-cat-stock';
    stockEl.textContent = evalState.stockText;

    body.append(badgesRow, title, stockEl);

    if (
      !quickMode &&
      evalState.reasonBadge &&
      (evalState.status === 'incompatible' ||
        evalState.status === 'stock-insuficiente' ||
        evalState.status === 'cupo-lleno')
    ) {
      const reasonEl = document.createElement('p');
      reasonEl.className = 'gm-cat-reason';
      reasonEl.textContent = evalState.reasonBadge;
      body.appendChild(reasonEl);
    }

    // 3. Control de acción (Stepper −/+ en 80g vs Botón toggle en Mix Grande)
    if (quickMode && product.stockGramos >= MIN_BAG_GRAMS) {
      const maxQty = Math.min(20, Math.floor(product.stockGramos / MIN_BAG_GRAMS));

      if (quickQty > 0) {
        const stepper = document.createElement('div');
        stepper.className = 'gm-cat-stepper';

        const decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.className = 'gm-cat-stepper-btn';
        decBtn.appendChild(createStepperIconSvg('minus'));
        decBtn.setAttribute('aria-label', `Restar una bolsita de ${product.nombre}`);
        decBtn.addEventListener('click', () => {
          eventBus.emit('catalogo:cantidad80gCambiada', { productId: product.id, delta: -1 });
        });

        const valSpan = document.createElement('span');
        valSpan.className = 'gm-cat-stepper-val';
        valSpan.textContent = `${quickQty}`;

        const incBtn = document.createElement('button');
        incBtn.type = 'button';
        incBtn.className = 'gm-cat-stepper-btn';
        incBtn.appendChild(createStepperIconSvg('plus'));
        incBtn.disabled = quickQty >= maxQty;
        incBtn.setAttribute('aria-label', `Sumar una bolsita de ${product.nombre}`);
        incBtn.addEventListener('click', () => {
          eventBus.emit('catalogo:cantidad80gCambiada', { productId: product.id, delta: 1 });
        });

        stepper.append(decBtn, valSpan, incBtn);
        card.append(mediaWrap, body, stepper);
        return card;
      }

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'gm-cat-action gm-cat-action--disponible';
      addBtn.textContent = '+ Sumar bolsita ($1.000)';
      addBtn.addEventListener('click', () => {
        eventBus.emit('catalogo:cantidad80gCambiada', { productId: product.id, delta: 1 });
        card.classList.add('gm-cat-card--pulse');
        window.setTimeout(() => card.classList.remove('gm-cat-card--pulse'), 320);
      });

      card.append(mediaWrap, body, addBtn);
      return card;
    }

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = `gm-cat-action gm-cat-action--${evalState.status}`;
    actionBtn.disabled = !evalState.canSelect;
    actionBtn.textContent = evalState.buttonLabel;

    if (evalState.canSelect) {
      actionBtn.addEventListener('click', () => {
        if (evalState.status === 'seleccionado') {
          eventBus.emit('catalogo:quitarSabor', { productId: product.id });
        } else {
          eventBus.emit('catalogo:saborSeleccionado', { productId: product.id });
          if (
            state.mixContext?.tier &&
            state.mixContext.selectedIds.length + 1 >= state.mixContext.tier.maxFlavors
          ) {
            burstButtonConfetti(
              actionBtn,
              product.categoria === 'acido'
                ? 'acid'
                : product.categoria === 'salado'
                  ? 'salty'
                  : 'party'
            );
          }
        }
        card.classList.add('gm-cat-card--pulse');
        window.setTimeout(() => card.classList.remove('gm-cat-card--pulse'), 320);
      });
    }

    card.append(mediaWrap, body, actionBtn);
    return card;
  }

  function renderProducts(): void {
    if (!loadingGrid || !productsGrid || !emptyBox) return;

    if (errorBox && errorTextEl) {
      if (state.errorMessage) {
        errorTextEl.textContent = state.errorMessage;
        errorBox.hidden = false;
      } else {
        errorBox.hidden = true;
      }
    }

    if (state.isLoading) {
      loadingGrid.hidden = false;
      productsGrid.hidden = true;
      emptyBox.hidden = true;
      if (resultsCountEl) resultsCountEl.textContent = 'Cargando sabores...';
      return;
    }

    loadingGrid.hidden = true;

    let visibleProducts = catalogoService.filterProducts(state.allProducts, state.filter);
    if (state.hideIncompatible && state.mixContext && !isQuick80gMode()) {
      visibleProducts = visibleProducts.filter((item) =>
        isProductCompatibleWithMix(item, state.mixContext)
      );
    }

    if (resultsCountEl) {
      const total = visibleProducts.length;
      resultsCountEl.textContent = total === 1 ? '1 sabor' : `${total} sabores`;
    }

    if (visibleProducts.length === 0) {
      productsGrid.hidden = true;
      productsGrid.innerHTML = '';
      if (companionCard) companionCard.hidden = true;
      emptyBox.hidden = false;
      return;
    }

    emptyBox.hidden = true;
    productsGrid.hidden = false;
    productsGrid.innerHTML = '';

    const animateNow = shouldAnimateGrid;
    shouldAnimateGrid = false;

    const fragment = document.createDocumentFragment();
    visibleProducts.forEach((product, idx) => {
      const card = createProductCard(product);
      if (animateNow) {
        card.classList.add('gm-cat-card--enter');
        card.style.setProperty('--stagger-idx', String(Math.min(idx, 6)));
      }
      fragment.appendChild(card);
    });
    productsGrid.appendChild(fragment);

    // Si hay <= 3 sabores visibles y hay algún filtro activo, mostramos la tarjeta compañera con Mascota A
    if (companionCard) {
      const hasActiveFilter =
        state.filter.tipo !== 'todos' ||
        state.filter.categoria !== 'todas' ||
        state.filter.query.trim().length > 0 ||
        state.hideIncompatible;
      companionCard.hidden = !(
        visibleProducts.length <= 3 &&
        hasActiveFilter &&
        state.allProducts.length > visibleProducts.length
      );
    }
  }

  async function loadInventory(): Promise<void> {
    state.isLoading = true;
    state.errorMessage = null;
    renderProducts();

    const result = await catalogoService.loadProductsWithMeta();
    state.allProducts = result.products;
    state.errorMessage = result.errorMessage;
    state.isLoading = false;
    renderProducts();
  }

  function resetAllFilters(): void {
    state.filter = { query: '', tipo: 'todos', categoria: 'todas' };
    state.hideIncompatible = false;
    shouldAnimateGrid = true;
    if (searchInput) searchInput.value = '';
    if (clearSearchBtn) clearSearchBtn.hidden = true;
    if (hideIncompatibleInput) hideIncompatibleInput.checked = false;
    renderTypeChips();
    renderCategoryChips();
    renderProducts();
  }

  searchInput.addEventListener('input', () => {
    state.filter = { ...state.filter, query: searchInput.value };
    shouldAnimateGrid = true;
    if (clearSearchBtn) clearSearchBtn.hidden = searchInput.value.trim().length === 0;
    renderProducts();
  });

  clearSearchBtn?.addEventListener('click', () => {
    searchInput.value = '';
    state.filter = { ...state.filter, query: '' };
    shouldAnimateGrid = true;
    clearSearchBtn.hidden = true;
    searchInput.focus();
    renderProducts();
  });

  hideIncompatibleInput?.addEventListener('change', () => {
    state.hideIncompatible = hideIncompatibleInput.checked;
    shouldAnimateGrid = true;
    renderProducts();
  });

  resetFiltersBtn?.addEventListener('click', resetAllFilters);
  companionResetBtn?.addEventListener('click', resetAllFilters);
  retryBtn?.addEventListener('click', () => {
    void loadInventory();
  });

  // Eventos de la micro-ficha de sabor
  detailClose?.addEventListener('click', closeFlavorDetail);
  detailOverlay?.addEventListener('click', closeFlavorDetail);
  detailAction?.addEventListener('click', () => {
    const product = state.activeDetailProduct;
    if (!product) return;
    if (isQuick80gMode()) {
      eventBus.emit('catalogo:cantidad80gCambiada', { productId: product.id, delta: 1 });
    } else if (state.mixContext?.selectedIds.includes(product.id)) {
      eventBus.emit('catalogo:quitarSabor', { productId: product.id });
    } else {
      eventBus.emit('catalogo:saborSeleccionado', { productId: product.id });
    }
    closeFlavorDetail();
  });

  document.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape' && state.activeDetailProduct) {
      closeFlavorDetail();
    }
  });

  // Sincronización desacoplada desde `mix-builder`
  eventBus.on('mix:contextoActualizado', (mixContext) => {
    state.mixContext = mixContext;
    renderMixBanner();
    renderProducts();
  });

  renderSkeletons();
  renderTypeChips();
  renderCategoryChips();
  renderMixBanner();
  void loadInventory();
}
