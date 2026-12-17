import { makeOffscreenBuffer } from "../../../core/buffer_utils";
import { ClickDetector } from "../../../core/click_detector";
import { globalConfig, SUPPORT_TOUCH } from "../../../core/config";
import { DrawParameters } from "../../../core/draw_parameters";
import { drawRotatedSprite } from "../../../core/draw_utils";
import { Loader } from "../../../core/loader";
import { clamp, makeDiv, removeAllChildren } from "../../../core/utils";
import {
    Vector,
    enumDirection,
    enumDirectionToAngle,
    enumDirectionToVector,
    enumInvertedDirections,
} from "../../../core/vector";
import { T } from "../../../translations";
import { getCodeFromBuildingData } from "../../building_codes";
import { KEYMAPPINGS } from "../../key_action_mapper";
import { defaultBuildingVariant } from "../../meta_building";
import { layers } from "../../root";
import { THEME } from "../../theme";
import { DynamicDomAttach } from "../dynamic_dom_attach";
import { HUDBuildingPlacerLogic } from "./building_placer_logic";

export class HUDBuildingPlacer extends HUDBuildingPlacerLogic {
    /**
     * @param {HTMLElement} parent
     */
    createElements(parent) {
        this.element = makeDiv(parent, "ingame_HUD_PlacementHints", [], ``);

        this.buildingInfoElements = {};
        this.buildingInfoElements.label = makeDiv(this.element, null, ["buildingLabel"], "Extract");
        this.buildingInfoElements.desc = makeDiv(this.element, null, ["description"], "");
        this.buildingInfoElements.descText = makeDiv(this.buildingInfoElements.desc, null, ["text"], "");
        this.buildingInfoElements.additionalInfo = makeDiv(
            this.buildingInfoElements.desc,
            null,
            ["additionalInfo"],
            ""
        );
        this.buildingInfoElements.hotkey = makeDiv(this.buildingInfoElements.desc, null, ["hotkey"], "");
        this.buildingInfoElements.tutorialImage = makeDiv(this.element, null, ["buildingImage"]);

        this.variantsElement = makeDiv(parent, "ingame_HUD_PlacerVariants");

        const compact = this.root.app.settings.getAllSettings().compactBuildingInfo;
        this.element.classList.toggle("compact", compact);
        this.variantsElement.classList.toggle("compact", compact);

        if (SUPPORT_TOUCH) {
            this.touchControls = makeDiv(parent, "ingame_HUD_TouchControls");
            this.touchControls.hidden = this.root.app.lastInputMode !== "touch";
            this.touchDirectionGuide = makeDiv(this.touchControls, null, ["touch-direction"], "—");
            this.touchDirectionGuide.setAttribute("aria-label", T.ingame.touchControls.direction);
            this.touchDirectionGuide.title = T.ingame.touchControls.direction;
            const actions = [
                ["rotate", T.ingame.touchControls.rotate, () => {
                    if (this.currentMetaBuilding.get()) this.tryRotate();
                    else this.root.hud.parts.blueprintPlacer?.rotateBlueprint();
                }],
                ["erase", T.ingame.touchControls.erase, () => {
                    this.abortPlacement();
                    this.root.hud.parts.blueprintPlacer?.abortPlacement();
                    this.root.hud.parts.massSelector?.clearSelection();
                    this.abortDragging();
                    this.root.camera.touchDeleteMode = !this.root.camera.touchDeleteMode;
                    this.syncTouchDeleteMode();
                }]
            ];
            for (const [id, label, action] of actions) {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "styledButton touch-" + id;
                button.textContent = label;
                this.touchControls.appendChild(button);
                this.trackClicks(button, action, { consumeEvents: true });
                if (id === "erase") this.touchEraseButton = button;
            }
            this.syncTouchDeleteMode();
        }
    }

    openTouchContextMenu(screenPos, worldPos) {
        const parts = this.root.hud.parts;
        const camera = this.root.camera;
        if (camera.touchDeleteMode || camera.getTouchPlacementSelection() ||
            this.root.hud.hasBlockingOverlayOpen()) return;

        const labels = T.ingame.touchContext;
        const options = [];
        const actions = new Map();
        const add = (id, text, action) => {
            options.push({ value: id, text });
            actions.set(id, action);
        };
        const atPressedPosition = action => {
            const previous = this.root.app.mousePosition;
            this.root.app.mousePosition = camera.worldToScreen(worldPos);
            try { action(); } finally { this.root.app.mousePosition = previous; }
        };

        if (parts.waypoints) {
            add("marker", labels.marker, () => parts.waypoints.requestSaveMarker({ worldPos }));
            let existing;
            atPressedPosition(() => { existing = parts.waypoints.findCurrentIntersectedWaypoint(); });
            if (existing && parts.waypoints.isWaypointDeletable(existing)) {
                add("editMarker", labels.editMarker, () => parts.waypoints.requestSaveMarker({ waypoint: existing }));
            }
            add("hub", labels.hub, () => {
                const hub = parts.waypoints.waypoints.find(w => !w.label);
                if (hub) parts.waypoints.moveToWaypoint(hub);
            });
        }
        if (!camera.getIsMapOverlayActive()) {
            const selector = parts.massSelector;
            add("pick", labels.pick, () => atPressedPosition(() => this.startPipette()));
            if (selector) {
                add("select", selector.touchSelectionMode ? labels.cancelSelect : labels.select, () => {
                    const wasSelecting = selector.touchSelectionMode;
                    selector.clearSelection();
                    selector.touchSelectionMode = !wasSelecting;
                });
                if (selector.selectedUids.size) {
                    add("copy", labels.copy, () => selector.startCopy());
                    add("cut", labels.cut, () => selector.confirmCut());
                    add("delete", labels.delete, () => selector.confirmDelete());
                    add("clearBelts", labels.clearBelts, () => selector.clearBelts());
                    add("clearSelection", labels.clearSelection, () => selector.clearSelection());
                }
            }
            if (parts.blueprintPlacer?.lastBlueprintUsed?.layer === this.root.currentLayer) {
                add("paste", labels.paste, () => parts.blueprintPlacer.pasteBlueprint());
            }
        }
        if (parts.wiresOverlay && this.root.gameMode.getSupportsWires()) {
            add("layer", labels.layer, () => parts.wiresOverlay.switchLayers());
        }
        if (!options.length) return;
        // Reuse the existing scrollable dialog and game actions, including unlock
        // checks and destructive-action confirmations, rather than inventing new rules.
        const { optionSelected } = parts.dialogs.showOptionChooser(labels.title, { options, active: "" });
        // The chooser dispatches its selection before closing. Wait for the
        // current call stack to finish so nested dialogs open on a clean stack.
        optionSelected.add(id => Promise.resolve().then(() => actions.get(id)?.()));
    }

    syncTouchDeleteMode() {
        if (!this.touchEraseButton) return;
        this.touchEraseButton.setAttribute("aria-pressed", String(this.root.camera.touchDeleteMode));
    }

    initialize() {
        super.initialize();
        if (this.touchControls) {
            this.touchInputActive = this.root.app.lastInputMode === "touch";
            document.body.classList.toggle("touch-hud", this.touchInputActive);
            this.touchToolbarObserver = new ResizeObserver(entries => {
                const height = entries[0]?.borderBoxSize?.[0]?.blockSize ?? entries[0]?.contentRect.height ?? 0;
                document.body.style.setProperty("--touch-toolbar-height", Math.ceil(height) + "px");
            });
            this.root.hud.signals.selectedPlacementBuildingChanged.add(building => {
                if (building) {
                    this.root.camera.touchDeleteMode = false;
                    this.syncTouchDeleteMode();
                }
            }, this);
        }

        // Bind to signals
        this.signals.variantChanged.add(this.rerenderVariants, this);
        this.root.hud.signals.buildingSelectedForPlacement.add(this.startSelection, this);

        this.domAttach = new DynamicDomAttach(this.root, this.element, { trackHover: true });
        this.variantsAttach = new DynamicDomAttach(this.root, this.variantsElement, {});

        this.currentInterpolatedCornerTile = new Vector();

        this.lockIndicatorSprites = {};
        [...layers, "error"].forEach(layer => {
            this.lockIndicatorSprites[layer] = this.makeLockIndicatorSprite(layer);
        });

        //

        /**
         * Stores the click detectors for the variants so we can clean them up later
         * @type {Array<ClickDetector>}
         */
        this.variantClickDetectors = [];
    }

    /**
     * Makes the lock indicator sprite for the given layer
     * @param {string} layer
     */
    makeLockIndicatorSprite(layer) {
        const dims = 48;
        const [canvas, context] = makeOffscreenBuffer(dims, dims, {
            smooth: true,
            reusable: false,
            label: "lock-direction-indicator",
        });

        context.fillStyle = THEME.map.directionLock[layer].color;
        context.strokeStyle = THEME.map.directionLock[layer].color;
        context.lineWidth = 2;

        const padding = 5;
        const height = dims * 0.5;
        const bottom = (dims + height) / 2;

        context.moveTo(padding, bottom);
        context.lineTo(dims / 2, bottom - height);
        context.lineTo(dims - padding, bottom);
        context.closePath();
        context.stroke();
        context.fill();

        return canvas;
    }

    /**
     * Rerenders the building info dialog
     */
    rerenderInfoDialog() {
        const metaBuilding = this.currentMetaBuilding.get();

        if (!metaBuilding) {
            return;
        }

        const variant = this.currentVariant.get();

        this.buildingInfoElements.label.innerHTML = T.buildings[metaBuilding.id][variant].name;
        this.buildingInfoElements.descText.innerHTML = T.buildings[metaBuilding.id][variant].description;

        const layer = this.root.currentLayer;

        let rawBinding = KEYMAPPINGS.buildings[metaBuilding.getId() + "_" + layer];
        if (!rawBinding) {
            rawBinding = KEYMAPPINGS.buildings[metaBuilding.getId()];
        }

        if (rawBinding) {
            const binding = this.root.keyMapper.getBinding(rawBinding);
            this.buildingInfoElements.hotkey.innerHTML = T.ingame.buildingPlacement.hotkeyLabel.replace(
                "<key>",
                "<kbd>" + binding.getKeyCodeString() + "</kbd>"
            );
        } else {
            this.buildingInfoElements.hotkey.innerHTML = "";
        }

        this.buildingInfoElements.tutorialImage.setAttribute(
            "data-icon",
            "building_tutorials/" +
                metaBuilding.getId() +
                (variant === defaultBuildingVariant ? "" : "-" + variant) +
                ".png"
        );

        removeAllChildren(this.buildingInfoElements.additionalInfo);
        const additionalInfo = metaBuilding.getAdditionalStatistics(this.root, this.currentVariant.get());
        for (let i = 0; i < additionalInfo.length; ++i) {
            const [label, contents] = additionalInfo[i];
            this.buildingInfoElements.additionalInfo.innerHTML += `
                <label>${label}:</label>
                <span>${contents}</contents>
            `;
        }
    }

    cleanup() {
        super.cleanup();
        this.cleanupVariantClickDetectors();
        if (this.touchControls) {
            this.touchToolbarObserver?.disconnect();
            this.touchControls.remove();
            document.body.classList.remove("touch-hud");
            document.body.style.removeProperty("--touch-toolbar-height");
        }
    }

    /**
     * Cleans up all variant click detectors
     */
    cleanupVariantClickDetectors() {
        for (let i = 0; i < this.variantClickDetectors.length; ++i) {
            const detector = this.variantClickDetectors[i];
            detector.cleanup();
        }
        this.variantClickDetectors = [];
    }

    /**
     * Rerenders the variants displayed
     */
    rerenderVariants() {
        removeAllChildren(this.variantsElement);
        this.rerenderInfoDialog();

        const metaBuilding = this.currentMetaBuilding.get();

        // First, clear up all click detectors
        this.cleanupVariantClickDetectors();

        if (!metaBuilding) {
            return;
        }
        const availableVariants = metaBuilding.getAvailableVariants(this.root);
        if (availableVariants.length === 1) {
            return;
        }

        makeDiv(
            this.variantsElement,
            null,
            ["explanation"],
            T.ingame.buildingPlacement.cycleBuildingVariants.replace(
                "<key>",
                "<kbd>" +
                    this.root.keyMapper
                        .getBinding(KEYMAPPINGS.placement.cycleBuildingVariants)
                        .getKeyCodeString() +
                    "</kbd>"
            )
        );

        const container = makeDiv(this.variantsElement, null, ["variants"]);

        for (let i = 0; i < availableVariants.length; ++i) {
            const variant = availableVariants[i];

            const element = makeDiv(container, null, ["variant"]);
            element.classList.toggle("active", variant === this.currentVariant.get());
            makeDiv(element, null, ["label"], variant);

            const iconSize = 64;

            const dimensions = metaBuilding.getDimensions(variant);
            const sprite = metaBuilding.getPreviewSprite(0, variant);
            const spriteWrapper = makeDiv(element, null, ["iconWrap"]);
            spriteWrapper.setAttribute("data-tile-w", String(dimensions.x));
            spriteWrapper.setAttribute("data-tile-h", String(dimensions.y));

            spriteWrapper.innerHTML = sprite.getAsHTML(iconSize * dimensions.x, iconSize * dimensions.y);

            const detector = new ClickDetector(element, {
                consumeEvents: true,
                targetOnly: true,
            });
            detector.click.add(() => this.setVariant(variant));
        }
    }

    /**
     *
     * @param {DrawParameters} parameters
     */
    update() {
        super.update();
        if (this.touchControls) {
            // Place the controls inside the active toolbar's first grid row.
            // Moving only when the edit layer changes avoids per-frame layout reads.
            const toolbar = this.root.currentLayer === "wires"
                ? this.root.hud.parts.wiresToolbar : this.root.hud.parts.buildingsToolbar;
            if (toolbar?.element && this.touchControls.parentElement !== toolbar.element) {
                toolbar.element.prepend(this.touchControls);
                this.touchToolbarObserver?.disconnect();
                this.touchToolbarObserver?.observe(toolbar.element);
            }
            const touchActive = this.root.app.lastInputMode === "touch";
            if (this.touchInputActive !== touchActive) {
                this.touchInputActive = touchActive;
                document.body.classList.toggle("touch-hud", touchActive);
                if (!touchActive) {
                    this.root.camera.touchDeleteMode = false;
                    if (this.root.hud.parts.massSelector) this.root.hud.parts.massSelector.touchSelectionMode = false;
                    this.syncTouchDeleteMode();
                }
            }
            const hidden = !touchActive || !toolbar?.element || this.root.hud.hasBlockingOverlayOpen() ||
                this.root.camera.getIsMapOverlayActive();
            if (this.touchControls.hidden !== hidden) this.touchControls.hidden = hidden;
            const selected = this.currentMetaBuilding.get();
            const rotation = ((this.currentBaseRotation % 360) + 360) % 360;
            const direction = selected ? ["↑", "→", "↓", "←"][Math.round(rotation / 90) % 4] : "—";
            const label = this.root.hud.parts.massSelector?.touchSelectionMode
                ? T.ingame.touchContext.selecting
                : selected ? direction + " " + rotation + "°" : "—";
            if (this.touchDirectionGuide.textContent !== label) this.touchDirectionGuide.textContent = label;
            const rotationValue = selected ? String(rotation) : "";
            if (this.touchDirectionGuide.dataset.rotation !== rotationValue) {
                this.touchDirectionGuide.dataset.rotation = rotationValue;
            }
        }
    }

    draw(parameters) {
        if (this.root.camera.getIsMapOverlayActive()) {
            // Dont allow placing in overview mode
            this.domAttach.update(false);
            this.variantsAttach.update(false);
            return;
        }

        this.domAttach.update(!!this.currentMetaBuilding.get());
        this.variantsAttach.update(!!this.currentMetaBuilding.get());
        const metaBuilding = this.currentMetaBuilding.get();

        if (!metaBuilding) {
            return;
        }

        // For touch, show the ordinary blue placement sprite only while a finger
        // is positioning the selected building. Do not leave a stale cursor on release.
        if (this.root.camera.lastInputWasTouch && this.root.camera.touchPlacementSelection !== metaBuilding) return;

        // Draw direction lock
        if (this.isDirectionLockActive && !this.root.camera.touchPlacementSelection) {
            this.drawDirectionLock(parameters);
        } else {
            this.drawRegularPlacement(parameters);
        }

        if (metaBuilding.getShowWiresLayerPreview()) {
            this.drawLayerPeek(parameters);
        }
    }

    /**
     *
     * @param {DrawParameters} parameters
     */
    drawLayerPeek(parameters) {
        const mousePosition = this.root.app.mousePosition;
        if (!mousePosition) {
            // Not on screen
            return;
        }

        const worldPosition = this.root.camera.screenToWorld(mousePosition);

        // Draw peeker
        if (this.root.hud.parts.layerPreview) {
            this.root.hud.parts.layerPreview.renderPreview(
                parameters,
                worldPosition,
                1 / this.root.camera.zoomLevel
            );
        }
    }

    /**
     * @param {DrawParameters} parameters
     */
    drawRegularPlacement(parameters) {
        const mousePosition = this.root.app.mousePosition;
        if (!mousePosition) {
            // Not on screen
            return;
        }

        const metaBuilding = this.currentMetaBuilding.get();

        const worldPos = this.root.camera.screenToWorld(mousePosition);
        const mouseTile = worldPos.toTileSpace();

        // Compute best rotation variant
        const { rotation, rotationVariant, connectedEntities } =
            metaBuilding.computeOptimalDirectionAndRotationVariantAtTile({
                root: this.root,
                tile: mouseTile,
                rotation: this.currentBaseRotation,
                variant: this.currentVariant.get(),
                layer: metaBuilding.getLayer(),
            });

        // Check if there are connected entities
        if (connectedEntities) {
            for (let i = 0; i < connectedEntities.length; ++i) {
                const connectedEntity = connectedEntities[i];
                const connectedWsPoint = connectedEntity.components.StaticMapEntity.getTileSpaceBounds()
                    .getCenter()
                    .toWorldSpace();

                const startWsPoint = mouseTile.toWorldSpaceCenterOfTile();

                const startOffset = connectedWsPoint
                    .sub(startWsPoint)
                    .normalize()
                    .multiplyScalar(globalConfig.tileSize * 0.3);
                const effectiveStartPoint = startWsPoint.add(startOffset);
                const effectiveEndPoint = connectedWsPoint.sub(startOffset);

                parameters.context.globalAlpha = 0.6;

                // parameters.context.lineCap = "round";
                parameters.context.strokeStyle = "#7f7";
                parameters.context.lineWidth = 10;
                parameters.context.beginPath();
                parameters.context.moveTo(effectiveStartPoint.x, effectiveStartPoint.y);
                parameters.context.lineTo(effectiveEndPoint.x, effectiveEndPoint.y);
                parameters.context.stroke();
                parameters.context.globalAlpha = 1;
                // parameters.context.lineCap = "square";
            }
        }

        // Synchronize rotation and origin
        this.fakeEntity.layer = metaBuilding.getLayer();
        const staticComp = this.fakeEntity.components.StaticMapEntity;
        staticComp.origin = mouseTile;
        staticComp.rotation = rotation;
        metaBuilding.updateVariants(this.fakeEntity, rotationVariant, this.currentVariant.get());
        staticComp.code = getCodeFromBuildingData(
            this.currentMetaBuilding.get(),
            this.currentVariant.get(),
            rotationVariant
        );

        const canBuild = this.root.logic.checkCanPlaceEntity(this.fakeEntity, {});

        // Fade in / out
        parameters.context.lineWidth = 1;

        // Determine the bounds and visualize them
        const entityBounds = staticComp.getTileSpaceBounds();
        const drawBorder = -3;
        if (canBuild) {
            parameters.context.strokeStyle = "rgba(56, 235, 111, 0.5)";
            parameters.context.fillStyle = "rgba(56, 235, 111, 0.2)";
        } else {
            parameters.context.strokeStyle = "rgba(255, 0, 0, 0.2)";
            parameters.context.fillStyle = "rgba(255, 0, 0, 0.2)";
        }

        parameters.context.beginPath();
        parameters.context.roundRect(
            entityBounds.x * globalConfig.tileSize - drawBorder,
            entityBounds.y * globalConfig.tileSize - drawBorder,
            entityBounds.w * globalConfig.tileSize + 2 * drawBorder,
            entityBounds.h * globalConfig.tileSize + 2 * drawBorder,
            4
        );
        parameters.context.stroke();
        // parameters.context.fill();
        parameters.context.globalAlpha = 1;

        // HACK to draw the entity sprite
        const previewSprite = metaBuilding.getBlueprintSprite(rotationVariant, this.currentVariant.get());
        // Touch placement preview and committed building use exactly the same tile.
        // Keep the original smooth cursor preview for mouse users.
        staticComp.origin = this.root.camera.lastInputWasTouch
            ? mouseTile : worldPos.divideScalar(globalConfig.tileSize).subScalars(0.5, 0.5);
        staticComp.drawSpriteOnBoundsClipped(parameters, previewSprite);
        staticComp.origin = mouseTile;

        // Draw ejectors
        if (canBuild) {
            this.drawMatchingAcceptorsAndEjectors(parameters);
        }
    }

    /**
     * Checks if there are any entities in the way, returns true if there are
     * @param {Vector} from
     * @param {Vector} to
     * @param {Vector[]=} ignorePositions
     * @returns
     */
    checkForObstales(from, to, ignorePositions = []) {
        assert(from.x === to.x || from.y === to.y, "Must be a straight line");

        const prop = from.x === to.x ? "y" : "x";
        const current = from.copy();

        const metaBuilding = this.currentMetaBuilding.get();
        this.fakeEntity.layer = metaBuilding.getLayer();
        const staticComp = this.fakeEntity.components.StaticMapEntity;
        staticComp.origin = current;
        staticComp.rotation = 0;
        metaBuilding.updateVariants(this.fakeEntity, 0, this.currentVariant.get());
        staticComp.code = getCodeFromBuildingData(
            this.currentMetaBuilding.get(),
            this.currentVariant.get(),
            0
        );

        const start = Math.min(from[prop], to[prop]);
        const end = Math.max(from[prop], to[prop]);

        for (let i = start; i <= end; i++) {
            current[prop] = i;
            if (ignorePositions.some(p => p.distanceSquare(current) < 0.1)) {
                continue;
            }
            if (!this.root.logic.checkCanPlaceEntity(this.fakeEntity, { allowReplaceBuildings: false })) {
                return true;
            }
        }
        return false;
    }

    /**
     * @param {DrawParameters} parameters
     */
    drawDirectionLock(parameters) {
        const mousePosition = this.root.app.mousePosition;
        if (!mousePosition) {
            // Not on screen
            return;
        }

        const applyStyles = look => {
            parameters.context.fillStyle = THEME.map.directionLock[look].color;
            parameters.context.strokeStyle = THEME.map.directionLock[look].background;
            parameters.context.lineWidth = 10;
        };

        if (!this.lastDragTile) {
            // Not dragging yet
            applyStyles(this.root.currentLayer);
            const mouseWorld = this.root.camera.screenToWorld(mousePosition);
            parameters.context.beginCircle(mouseWorld.x, mouseWorld.y, 4);
            parameters.context.fill();
            return;
        }

        const mouseWorld = this.root.camera.screenToWorld(mousePosition);
        const mouseTile = mouseWorld.toTileSpace();
        const startLine = this.lastDragTile.toWorldSpaceCenterOfTile();
        const endLine = mouseTile.toWorldSpaceCenterOfTile();
        const midLine = this.currentDirectionLockCorner.toWorldSpaceCenterOfTile();
        const anyObstacle =
            this.checkForObstales(this.lastDragTile, this.currentDirectionLockCorner, [
                this.lastDragTile,
                mouseTile,
            ]) ||
            this.checkForObstales(this.currentDirectionLockCorner, mouseTile, [this.lastDragTile, mouseTile]);

        if (anyObstacle) {
            applyStyles("error");
        } else {
            applyStyles(this.root.currentLayer);
        }

        parameters.context.beginCircle(mouseWorld.x, mouseWorld.y, 4);
        parameters.context.fill();

        parameters.context.beginCircle(startLine.x, startLine.y, 8);
        parameters.context.fill();

        parameters.context.beginPath();
        parameters.context.moveTo(startLine.x, startLine.y);
        parameters.context.lineTo(midLine.x, midLine.y);
        parameters.context.lineTo(endLine.x, endLine.y);
        parameters.context.stroke();

        parameters.context.beginCircle(endLine.x, endLine.y, 5);
        parameters.context.fill();

        // Draw arrow
        const arrowSprite = this.lockIndicatorSprites[anyObstacle ? "error" : this.root.currentLayer];
        const path = this.computeDirectionLockPath();
        for (let i = 0; i < path.length - 1; i += 1) {
            const { rotation, tile } = path[i];
            const worldPos = tile.toWorldSpaceCenterOfTile();
            const angle = Math.radians(rotation);

            parameters.context.translate(worldPos.x, worldPos.y);
            parameters.context.rotate(angle);
            parameters.context.drawImage(
                arrowSprite,
                -6,
                -globalConfig.halfTileSize -
                    clamp((this.root.time.realtimeNow() * 1.5) % 1.0, 0, 1) * 1 * globalConfig.tileSize +
                    globalConfig.halfTileSize -
                    6,
                12,
                12
            );
            parameters.context.rotate(-angle);
            parameters.context.translate(-worldPos.x, -worldPos.y);
        }
    }

    /**
     * @param {DrawParameters} parameters
     */
    drawMatchingAcceptorsAndEjectors(parameters) {
        const acceptorComp = this.fakeEntity.components.ItemAcceptor;
        const ejectorComp = this.fakeEntity.components.ItemEjector;
        const staticComp = this.fakeEntity.components.StaticMapEntity;
        const beltComp = this.fakeEntity.components.Belt;
        const minerComp = this.fakeEntity.components.Miner;

        const goodArrowSprite = Loader.getSprite("sprites/misc/slot_good_arrow.png");
        const badArrowSprite = Loader.getSprite("sprites/misc/slot_bad_arrow.png");

        // Just ignore the following code please ... thanks!

        const offsetShift = 10;

        /**
         * @type {Array<import("../../components/item_acceptor").ItemAcceptorSlot>}
         */
        let acceptorSlots = [];
        /**
         * @type {Array<import("../../components/item_ejector").ItemEjectorSlot>}
         */
        let ejectorSlots = [];

        if (ejectorComp) {
            ejectorSlots = ejectorComp.slots.slice();
        }

        if (acceptorComp) {
            acceptorSlots = acceptorComp.slots.slice();
        }

        if (beltComp) {
            const fakeEjectorSlot = beltComp.getFakeEjectorSlot();
            const fakeAcceptorSlot = beltComp.getFakeAcceptorSlot();
            ejectorSlots.push(fakeEjectorSlot);
            acceptorSlots.push(fakeAcceptorSlot);
        }

        // Go over all slots
        for (let i = 0; i < acceptorSlots.length; ++i) {
            const slot = acceptorSlots[i];

            const acceptorSlotWsTile = staticComp.localTileToWorld(slot.pos);
            const acceptorSlotWsPos = acceptorSlotWsTile.toWorldSpaceCenterOfTile();

            const direction = slot.direction;
            const worldDirection = staticComp.localDirectionToWorld(direction);

            // Figure out which tile ejects to this slot
            const sourceTile = acceptorSlotWsTile.add(enumDirectionToVector[worldDirection]);

            let isBlocked = false;
            let isConnected = false;

            // Find entity which is on that tile
            const sourceEntity = this.root.map.getLayerContentXY(
                sourceTile.x,
                sourceTile.y,
                this.fakeEntity.layer
            );

            // Check for the entity:
            if (sourceEntity) {
                const sourceEjector = sourceEntity.components.ItemEjector;
                const sourceBeltComp = sourceEntity.components.Belt;
                const sourceStaticComp = sourceEntity.components.StaticMapEntity;
                const ejectorAcceptLocalTile = sourceStaticComp.worldToLocalTile(acceptorSlotWsTile);

                // If this entity is on the same layer as the slot - if so, it can either be
                // connected, or it can not be connected and thus block the input
                if (sourceEjector && sourceEjector.anySlotEjectsToLocalTile(ejectorAcceptLocalTile)) {
                    // This one is connected, all good
                    isConnected = true;
                } else if (
                    sourceBeltComp &&
                    sourceStaticComp.localDirectionToWorld(sourceBeltComp.direction) ===
                        enumInvertedDirections[worldDirection]
                ) {
                    // Belt connected
                    isConnected = true;
                } else {
                    // This one is blocked
                    isBlocked = true;
                }
            }

            const alpha = isConnected || isBlocked ? 1.0 : 0.3;
            const sprite = isBlocked ? badArrowSprite : goodArrowSprite;

            parameters.context.globalAlpha = alpha;
            drawRotatedSprite({
                parameters,
                sprite,
                x: acceptorSlotWsPos.x,
                y: acceptorSlotWsPos.y,
                angle: Math.radians(enumDirectionToAngle[enumInvertedDirections[worldDirection]]),
                size: 13,
                offsetY: offsetShift + 13,
            });
            parameters.context.globalAlpha = 1;
        }

        // Go over all slots
        for (let ejectorSlotIndex = 0; ejectorSlotIndex < ejectorSlots.length; ++ejectorSlotIndex) {
            const slot = ejectorSlots[ejectorSlotIndex];

            const ejectorSlotLocalTile = slot.pos.add(enumDirectionToVector[slot.direction]);
            const ejectorSlotWsTile = staticComp.localTileToWorld(ejectorSlotLocalTile);

            const ejectorSLotWsPos = ejectorSlotWsTile.toWorldSpaceCenterOfTile();
            const ejectorSlotWsDirection = staticComp.localDirectionToWorld(slot.direction);

            let isBlocked = false;
            let isConnected = false;

            // Find entity which is on that tile
            const destEntity = this.root.map.getLayerContentXY(
                ejectorSlotWsTile.x,
                ejectorSlotWsTile.y,
                this.fakeEntity.layer
            );

            // Check for the entity:
            if (destEntity) {
                const destAcceptor = destEntity.components.ItemAcceptor;
                const destStaticComp = destEntity.components.StaticMapEntity;
                const destMiner = destEntity.components.Miner;

                const destLocalTile = destStaticComp.worldToLocalTile(ejectorSlotWsTile);
                const destLocalDir = destStaticComp.worldDirectionToLocal(ejectorSlotWsDirection);
                if (destAcceptor && destAcceptor.findMatchingSlot(destLocalTile, destLocalDir)) {
                    // This one is connected, all good
                    isConnected = true;
                } else if (destEntity.components.Belt && destLocalDir === enumDirection.top) {
                    // Connected to a belt
                    isConnected = true;
                } else if (minerComp && minerComp.chainable && destMiner && destMiner.chainable) {
                    // Chainable miners connected to eachother
                    isConnected = true;
                } else {
                    // This one is blocked
                    isBlocked = true;
                }
            }

            const alpha = isConnected || isBlocked ? 1.0 : 0.3;
            const sprite = isBlocked ? badArrowSprite : goodArrowSprite;

            parameters.context.globalAlpha = alpha;
            drawRotatedSprite({
                parameters,
                sprite,
                x: ejectorSLotWsPos.x,
                y: ejectorSLotWsPos.y,
                angle: Math.radians(enumDirectionToAngle[ejectorSlotWsDirection]),
                size: 13,
                offsetY: offsetShift,
            });
            parameters.context.globalAlpha = 1;
        }
    }
}
