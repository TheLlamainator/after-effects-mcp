








function createComposition(args) {
    try {
        var name = args.name || "New Composition";
        var width = parseInt(args.width) || 1920;
        var height = parseInt(args.height) || 1080;
        var pixelAspect = parseFloat(args.pixelAspect) || 1.0;
        var duration = parseFloat(args.duration) || 10.0;
        var frameRate = parseFloat(args.frameRate) || 30.0;
        var bgColor = args.backgroundColor ? [args.backgroundColor.r/255, args.backgroundColor.g/255, args.backgroundColor.b/255] : [0, 0, 0];
        var newComp = app.project.items.addComp(name, width, height, pixelAspect, duration, frameRate);
        if (args.backgroundColor) {
            newComp.bgColor = bgColor;
        }
        return JSON.stringify({
            status: "success", message: "Composition created successfully",
            composition: { name: newComp.name, id: newComp.id, width: newComp.width, height: newComp.height, pixelAspect: newComp.pixelAspect, duration: newComp.duration, frameRate: newComp.frameRate, bgColor: newComp.bgColor }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}


function createTextLayer(args) {
    try {
        var text = args.text || "Text Layer";
        var position = args.position || [960, 540];
        var fontSize = args.fontSize || 72;
        var color = args.color || [1, 1, 1];
        var startTime = args.startTime || 0;
        var duration = args.duration || 5;
        var fontFamily = args.fontFamily || "Arial";
        var alignment = args.alignment || "center";
        var comp = resolveComp(args);
        var textLayer = comp.layers.addText(text);
        var textProp = textLayer.property("ADBE Text Properties").property("ADBE Text Document");
        var textDocument = textProp.value;
        textDocument.fontSize = fontSize;
        textDocument.fillColor = color;
        textDocument.font = fontFamily;
        if (alignment === "left") { textDocument.justification = ParagraphJustification.LEFT_JUSTIFY; }
        else if (alignment === "center") { textDocument.justification = ParagraphJustification.CENTER_JUSTIFY; }
        else if (alignment === "right") { textDocument.justification = ParagraphJustification.RIGHT_JUSTIFY; }
        textProp.setValue(textDocument);
        textLayer.property("Position").setValue(position);
        textLayer.startTime = startTime;
        if (duration > 0) { textLayer.outPoint = startTime + duration; }
        return JSON.stringify({
            status: "success", message: "Text layer created successfully",
            layer: { name: textLayer.name, index: textLayer.index, type: "text", inPoint: textLayer.inPoint, outPoint: textLayer.outPoint, position: textLayer.property("Position").value }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}


function createShapeLayer(args) {
    try {
        var shapeType = args.shapeType || "rectangle";
        var position = args.position || [960, 540];
        var size = args.size || [200, 200];
        var fillColor = args.fillColor || [1, 0, 0];
        var strokeColor = args.strokeColor || [0, 0, 0];
        var strokeWidth = args.strokeWidth || 0;
        var startTime = args.startTime || 0;
        var duration = args.duration || 5;
        var name = args.name || "Shape Layer";
        var points = args.points || 5;
        var comp = resolveComp(args);
        var shapeLayer = comp.layers.addShape();
        shapeLayer.name = name;
        var contents = shapeLayer.property("Contents");
        var shapeGroup = contents.addProperty("ADBE Vector Group");
        var groupContents = shapeGroup.property("Contents");
        var shapePathProperty;
        if (shapeType === "rectangle") {
            shapePathProperty = groupContents.addProperty("ADBE Vector Shape - Rect");
            shapePathProperty.property("Size").setValue(size);
        } else if (shapeType === "ellipse") {
            shapePathProperty = groupContents.addProperty("ADBE Vector Shape - Ellipse");
            shapePathProperty.property("Size").setValue(size);
        } else if (shapeType === "polygon" || shapeType === "star") {
            shapePathProperty = groupContents.addProperty("ADBE Vector Shape - Star");
            shapePathProperty.property("Type").setValue(shapeType === "polygon" ? 1 : 2);
            shapePathProperty.property("Points").setValue(points);
            shapePathProperty.property("Outer Radius").setValue(size[0] / 2);
            if (shapeType === "star") { shapePathProperty.property("Inner Radius").setValue(size[0] / 3); }
        }
        var fill = groupContents.addProperty("ADBE Vector Graphic - Fill");
        fill.property("Color").setValue(fillColor);
        fill.property("Opacity").setValue(100);
        if (strokeWidth > 0) {
            var stroke = groupContents.addProperty("ADBE Vector Graphic - Stroke");
            stroke.property("Color").setValue(strokeColor);
            stroke.property("Stroke Width").setValue(strokeWidth);
            stroke.property("Opacity").setValue(100);
        }
        shapeLayer.property("Position").setValue(position);
        shapeLayer.startTime = startTime;
        if (duration > 0) { shapeLayer.outPoint = startTime + duration; }
        return JSON.stringify({
            status: "success", message: "Shape layer created successfully",
            layer: { name: shapeLayer.name, index: shapeLayer.index, type: "shape", shapeType: shapeType, inPoint: shapeLayer.inPoint, outPoint: shapeLayer.outPoint, position: shapeLayer.property("Position").value }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}


function createSolidLayer(args) {
    try {
        var color = args.color || [1, 1, 1];
        var name = args.name || "Solid Layer";
        var position = args.position || [960, 540];
        var size = args.size;
        var startTime = args.startTime || 0;
        var duration = args.duration || 5;
        var isAdjustment = args.isAdjustment || false;
        var comp = resolveComp(args);
        if (!size) { size = [comp.width, comp.height]; }
        var solidLayer;
        if (isAdjustment) {
            solidLayer = comp.layers.addSolid([0, 0, 0], name, size[0], size[1], 1);
            solidLayer.adjustmentLayer = true;
        } else {
            solidLayer = comp.layers.addSolid(color, name, size[0], size[1], 1);
        }
        solidLayer.property("Position").setValue(position);
        solidLayer.startTime = startTime;
        if (duration > 0) { solidLayer.outPoint = startTime + duration; }
        return JSON.stringify({
            status: "success", message: isAdjustment ? "Adjustment layer created successfully" : "Solid layer created successfully",
            layer: { name: solidLayer.name, index: solidLayer.index, type: isAdjustment ? "adjustment" : "solid", inPoint: solidLayer.inPoint, outPoint: solidLayer.outPoint, position: solidLayer.property("Position").value, isAdjustment: solidLayer.adjustmentLayer }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}


function setLayerProperties(args) {
    try {


        var position = args.position;
        var scale = args.scale;
        var rotation = args.rotation;
        var opacity = args.opacity;
        var startTime = args.startTime;
        var duration = args.duration;


        var textContent = args.text;
        var fontFamily = args.fontFamily;
        var fontSize = args.fontSize;
        var fillColor = args.fillColor;


        var comp = resolveComp(args);


        var layer = resolveLayer(comp, args, true);

        var changedProperties = [];
        var textDocumentChanged = false;
        var textProp = null;
        var textDocument = null;


        if (layer instanceof TextLayer && (textContent !== undefined || fontFamily !== undefined || fontSize !== undefined || fillColor !== undefined)) {
            var sourceTextProp = layer.property("Source Text");
            if (sourceTextProp && sourceTextProp.value) {
                var currentTextDocument = sourceTextProp.value;
                var updated = false;

                if (textContent !== undefined && textContent !== null && currentTextDocument.text !== textContent) {
                    currentTextDocument.text = textContent;
                    changedProperties.push("text");
                    updated = true;
                }
                if (fontFamily !== undefined && fontFamily !== null && currentTextDocument.font !== fontFamily) {


                    currentTextDocument.font = fontFamily;
                    changedProperties.push("fontFamily");
                    updated = true;
                }
                if (fontSize !== undefined && fontSize !== null && currentTextDocument.fontSize !== fontSize) {
                    currentTextDocument.fontSize = fontSize;
                    changedProperties.push("fontSize");
                    updated = true;
                }


                if (fillColor !== undefined && fillColor !== null &&
                    (currentTextDocument.fillColor[0] !== fillColor[0] ||
                     currentTextDocument.fillColor[1] !== fillColor[1] ||
                     currentTextDocument.fillColor[2] !== fillColor[2])) {
                    currentTextDocument.fillColor = fillColor;
                    changedProperties.push("fillColor");
                    updated = true;
                }


                if (updated) {
                    try {
                        sourceTextProp.setValue(currentTextDocument);
                        logToPanel("Applied changes to Text Document for layer: " + layer.name);
                    } catch (e) {
                        logToPanel("ERROR applying Text Document changes: " + e.toString());


                    }
                }

                 textDocument = currentTextDocument;

            } else {
                logToPanel("Warning: Could not access Source Text property for layer: " + layer.name);
            }
        }


        if (position !== undefined && position !== null) { layer.property("Position").setValue(position); changedProperties.push("position"); }
        if (scale !== undefined && scale !== null) { layer.property("Scale").setValue(scale); changedProperties.push("scale"); }
        if (rotation !== undefined && rotation !== null) {
            if (layer.threeDLayer) {

                layer.property("Z Rotation").setValue(rotation);
            } else {
                layer.property("Rotation").setValue(rotation);
            }
            changedProperties.push("rotation");
        }
        if (opacity !== undefined && opacity !== null) { layer.property("Opacity").setValue(opacity); changedProperties.push("opacity"); }
        if (startTime !== undefined && startTime !== null) { layer.startTime = startTime; changedProperties.push("startTime"); }
        if (duration !== undefined && duration !== null && duration > 0) {
            var actualStartTime = (startTime !== undefined && startTime !== null) ? startTime : layer.startTime;
            layer.outPoint = actualStartTime + duration;
            changedProperties.push("duration");
        }


        var returnLayerInfo = {
            name: layer.name,
            index: layer.index,
            position: layer.property("Position").value,
            scale: layer.property("Scale").value,
            rotation: layer.threeDLayer ? layer.property("Z Rotation").value : layer.property("Rotation").value,
            opacity: layer.property("Opacity").value,
            inPoint: layer.inPoint,
            outPoint: layer.outPoint,
            changedProperties: changedProperties
        };

        if (layer instanceof TextLayer && textDocument) {
            returnLayerInfo.text = textDocument.text;
            returnLayerInfo.fontFamily = textDocument.font;
            returnLayerInfo.fontSize = textDocument.fontSize;
            returnLayerInfo.fillColor = textDocument.fillColor;
        }


        logToPanel("Final check before return:");
        logToPanel("  Changed Properties: " + changedProperties.join(", "));
        logToPanel("  Return Layer Info Font: " + (returnLayerInfo.fontFamily || "N/A"));
        logToPanel("  TextDocument Font: " + (textDocument ? textDocument.font : "N/A"));

        return JSON.stringify({
            status: "success", message: "Layer properties updated successfully",
            layer: returnLayerInfo
        }, null, 2);
    } catch (error) {

        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}

function coerceScriptValue(rawValue) {
    if (rawValue === undefined || rawValue === null) {
        return rawValue;
    }

    if (typeof rawValue !== "string") {
        return rawValue;
    }

    var trimmed = rawValue.replace(/^\s+|\s+$/g, "");
    if (trimmed === "") {
        return rawValue;
    }


    var firstChar = trimmed.charAt(0);
    if (firstChar === "[" || firstChar === "{" || firstChar === '"' || trimmed === "true" || trimmed === "false" || trimmed === "null") {
        try {
            return JSON.parse(trimmed);
        } catch (e) {

        }
    }


    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
        return parseFloat(trimmed);
    }

    return rawValue;
}


function setLayerKeyframe(args) {
    var propertyName = args.propertyName;
    var timeInSeconds = Number(args.timeInSeconds);
    var value = args.value;
    try {
        var comp = resolveComp(args);
        var layer = resolveLayer(comp, args, true);

        var transformGroup = layer.property("Transform");
        if (!transformGroup) {
             return JSON.stringify({ success: false, message: "Transform properties not found for layer '" + layer.name + "' (type: " + layer.matchName + ")." });
        }

        var property = transformGroup.property(propertyName);
        if (!property) {

             if (layer.property("Effects") && layer.property("Effects").property(propertyName)) {
                 property = layer.property("Effects").property(propertyName);
             } else if (layer.property("Text") && layer.property("Text").property(propertyName)) {
                 property = layer.property("Text").property(propertyName);
            }

            if (!property) {
                 return JSON.stringify({ success: false, message: "Property '" + propertyName + "' not found on layer '" + layer.name + "'." });
            }
        }



        if (!property.canVaryOverTime) {
             return JSON.stringify({ success: false, message: "Property '" + propertyName + "' cannot be keyframed." });
        }


        if (property.numKeys === 0 && !property.isTimeVarying) {
             property.setValueAtTime(comp.time, property.value);
        }


        var normalizedValue = coerceScriptValue(value);
        property.setValueAtTime(timeInSeconds, normalizedValue);

        return JSON.stringify({ success: true, message: "Keyframe set for '" + propertyName + "' on layer '" + layer.name + "' at " + timeInSeconds + "s.", value: normalizedValue });
    } catch (e) {
        return JSON.stringify({ success: false, message: "Error setting keyframe: " + e.toString() + " (Line: " + e.line + ")" });
    }
}



function setLayerExpression(args) {
    var propertyName = args.propertyName;
    var expressionString = args.expressionString;
    try {
        var comp = resolveComp(args);
        var layer = resolveLayer(comp, args, true);

        var transformGroup = layer.property("Transform");
         if (!transformGroup) {


        }

        var property = transformGroup ? transformGroup.property(propertyName) : null;
         if (!property) {

             if (layer.property("Effects") && layer.property("Effects").property(propertyName)) {
                 property = layer.property("Effects").property(propertyName);
             } else if (layer.property("Text") && layer.property("Text").property(propertyName)) {
                 property = layer.property("Text").property(propertyName);
             }

            if (!property) {
                 return JSON.stringify({ success: false, message: "Property '" + propertyName + "' not found on layer '" + layer.name + "'." });
            }
        }

        if (!property.canSetExpression) {
            return JSON.stringify({ success: false, message: "Property '" + propertyName + "' does not support expressions." });
        }

        property.expression = expressionString;

        var action = expressionString === "" ? "removed" : "set";
        var exprState = expressionStatus(property, comp);
        if (exprState && exprState.error) {
            return JSON.stringify({ success: false, expressionError: exprState.error, message: "Expression was set on '" + propertyName + "' but After Effects reports an error: " + exprState.error + ". Fix it or remove it with an empty expression." });
        }
        return JSON.stringify({ success: true, message: "Expression " + action + " for '" + propertyName + "' on layer '" + layer.name + "'." });
    } catch (e) {
        return JSON.stringify({ success: false, message: "Error setting expression: " + e.toString() + " (Line: " + e.line + ")" });
    }
}

function tryAddEffect(layer, identifier, mode) {
    if (!identifier) {
        return null;
    }

    try {
        if (mode === "matchName") {
            return layer.Effects.addProperty(identifier);
        }
        if (mode === "name") {
            return layer.Effects.addProperty(identifier);
        }
    } catch (e) {
        return null;
    }

    return null;
}

function addEffectByAnyIdentifier(layer, effectIdentifier, effectName, effectMatchName) {
    var attempts = [];
    var effect = null;

    if (effectMatchName) {
        attempts.push({ value: effectMatchName, mode: "matchName" });
    }

    if (effectIdentifier) {
        attempts.push({ value: effectIdentifier, mode: "matchName" });
        attempts.push({ value: effectIdentifier, mode: "name" });
    }

    if (effectName) {
        attempts.push({ value: effectName, mode: "name" });
    }

    for (var i = 0; i < attempts.length; i++) {
        effect = tryAddEffect(layer, attempts[i].value, attempts[i].mode);
        if (effect) {
            return {
                effect: effect,
                resolvedBy: attempts[i]
            };
        }
    }

    return null;
}


function applyEffect(args) {
    try {

        var effectIdentifier = args.effect || args.effectIdentifier;
        var effectName = args.effectName;
        var effectMatchName = args.effectMatchName;
        var effectCategory = args.effectCategory || "";
        var presetPath = args.presetPath;
        var effectSettings = args.effectSettings || {};

        if (!effectIdentifier && !effectName && !effectMatchName && !presetPath) {
            throw new Error("You must specify effect, effectIdentifier, effectName, effectMatchName, or presetPath");
        }


        var comp = resolveComp(args);
        var layer = resolveLayer(comp, args, true);

        var effectResult;


        if (presetPath) {
            var presetFile = new File(presetPath);
            if (!presetFile.exists) {
                throw new Error("Effect preset file not found: " + presetPath);
            }


            layer.applyPreset(presetFile);
            effectResult = {
                type: "preset",
                name: presetPath.split('/').pop().split('\\').pop(),
                applied: true
            };
        }

        else if (effectMatchName || effectName || effectIdentifier) {
            var added = addEffectByAnyIdentifier(layer, effectIdentifier, effectName, effectMatchName);
            if (!added || !added.effect) {
                throw new Error("Could not add effect. Try a valid effectMatchName (for example: 'ADBE Gaussian Blur 2') or exact effect display name.");
            }

            var effect = added.effect;
            effectResult = {
                type: "effect",
                name: effect.name,
                matchName: effect.matchName,
                index: effect.propertyIndex,
                resolvedBy: added.resolvedBy
            };


            applyEffectSettings(effect, effectSettings);
        }

        return JSON.stringify({
            status: "success",
            message: "Effect applied successfully",
            effect: effectResult,
            layer: layerSummary(layer),
            composition: compSummary(comp)
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}


function applyEffectSettings(effect, settings) {

    var hasAnySetting = false;
    if (!settings) {
        return;
    }
    for (var key in settings) {
        if (settings.hasOwnProperty(key)) {
            hasAnySetting = true;
            break;
        }
    }
    if (!hasAnySetting) {
        return;
    }


    for (var propName in settings) {
        if (settings.hasOwnProperty(propName)) {
            try {

                var property = null;


                try {
                    property = effect.property(propName);
                } catch (e) {

                    for (var i = 1; i <= effect.numProperties; i++) {
                        var prop = effect.property(i);
                        if (prop.name === propName) {
                            property = prop;
                            break;
                        }
                    }
                }


                if (property && property.setValue) {
                    property.setValue(coerceScriptValue(settings[propName]));
                }
            } catch (e) {

                $.writeln("Error setting effect property '" + propName + "': " + e.toString());
            }
        }
    }
}

function findPropertyByNameOrMatchName(container, propertyName) {
    if (!container || !propertyName || !container.numProperties) {
        return null;
    }

    for (var i = 1; i <= container.numProperties; i++) {
        var candidate = container.property(i);
        if (candidate && (candidate.name === propertyName || candidate.matchName === propertyName)) {
            return candidate;
        }
    }

    return null;
}

function resolvePropertyPath(rootProperty, pathTokens) {
    var current = rootProperty;

    for (var i = 0; i < pathTokens.length; i++) {
        if (!current) {
            return null;
        }

        var token = pathTokens[i];
        var nextProperty = null;

        if (typeof token === "number") {
            nextProperty = current.property(token);
        } else {
            nextProperty = current.property(token);
            if (!nextProperty) {
                nextProperty = findPropertyByNameOrMatchName(current, token);
            }
        }

        current = nextProperty;
    }

    return current;
}

function normalizePropertyPath(pathInput) {
    if (pathInput instanceof Array) {
        return pathInput;
    }

    if (typeof pathInput === "string" && pathInput.length > 0) {
        return pathInput.split("/");
    }

    return [];
}

function readPropertyValue(prop) {
    try {
        if (!prop || prop.propertyType === PropertyType.NAMED_GROUP || prop.propertyType === PropertyType.INDEXED_GROUP) {
            return null;
        }
        return prop.value;
    } catch (e) {
        return null;
    }
}

function serializeEffectProperty(prop, includeValues, currentDepth, maxDepth) {
    var propertyInfo = {
        name: prop.name,
        matchName: prop.matchName,
        index: prop.propertyIndex,
        canSetExpression: !!prop.canSetExpression,
        canVaryOverTime: !!prop.canVaryOverTime,
        numKeys: prop.numKeys || 0,
        isGroup: prop.propertyType === PropertyType.NAMED_GROUP || prop.propertyType === PropertyType.INDEXED_GROUP,
        children: []
    };

    if (includeValues) {
        propertyInfo.value = readPropertyValue(prop);
    }

    if (propertyInfo.isGroup && currentDepth < maxDepth && prop.numProperties) {
        for (var i = 1; i <= prop.numProperties; i++) {
            var child = prop.property(i);
            if (child) {
                propertyInfo.children.push(serializeEffectProperty(child, includeValues, currentDepth + 1, maxDepth));
            }
        }
    }

    return propertyInfo;
}

function hasValue(v) {
    return v !== undefined && v !== null && v !== "";
}

// Resolve a composition from compId, compName, compIndex (project item index),
// or fall back to the active composition.
function resolveComp(args) {
    var params = args || {};
    var item = null;
    var i;

    if (hasValue(params.compId)) {
        try { item = app.project.itemByID(Number(params.compId)); } catch (e) { item = null; }
        if (!item || !(item instanceof CompItem)) {
            throw new Error("Composition not found with id " + params.compId);
        }
        return item;
    }

    if (hasValue(params.compName)) {
        for (i = 1; i <= app.project.numItems; i++) {
            var candidate = app.project.item(i);
            if (candidate instanceof CompItem && candidate.name === params.compName) {
                return candidate;
            }
        }
        throw new Error("Composition not found with name '" + params.compName + "'");
    }

    if (hasValue(params.compIndex)) {
        var idx = Number(params.compIndex);
        if (idx < 1 || idx > app.project.numItems) {
            throw new Error("Project item index out of range: " + idx);
        }
        item = app.project.item(idx);
        if (!(item instanceof CompItem)) {
            throw new Error("Project item " + idx + " ('" + item.name + "') is not a composition. Prefer compName or compId.");
        }
        return item;
    }

    if (app.project.activeItem instanceof CompItem) {
        return app.project.activeItem;
    }
    throw new Error("No composition specified (compId, compName or compIndex) and no composition is active.");
}

// Resolve a layer from layerId, layerName or layerIndex.
function resolveLayer(comp, args, required) {
    var params = args || {};
    var i;

    if (hasValue(params.layerId)) {
        var wanted = Number(params.layerId);
        for (i = 1; i <= comp.numLayers; i++) {
            var byId = comp.layer(i);
            if (byId.id === wanted) {
                return byId;
            }
        }
        throw new Error("Layer not found with id " + params.layerId + " in composition '" + comp.name + "'");
    }

    if (hasValue(params.layerName)) {
        for (i = 1; i <= comp.numLayers; i++) {
            if (comp.layer(i).name === params.layerName) {
                return comp.layer(i);
            }
        }
        throw new Error("Layer not found with name '" + params.layerName + "' in composition '" + comp.name + "'");
    }

    if (hasValue(params.layerIndex)) {
        var idx = Number(params.layerIndex);
        if (idx < 1 || idx > comp.numLayers) {
            throw new Error("Layer index " + idx + " out of range in composition '" + comp.name + "' (" + comp.numLayers + " layers)");
        }
        return comp.layer(idx);
    }

    if (required === false) {
        return null;
    }
    throw new Error("Provide layerId, layerName or layerIndex.");
}

function compSummary(comp) {
    return { id: comp.id, name: comp.name };
}

function layerSummary(layer) {
    var info = { index: layer.index, name: layer.name };
    try { info.id = layer.id; } catch (e) {}
    return info;
}

function resolveCompAndLayer(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, true);

    return {
        comp: comp,
        layer: layer,
        compIndex: comp.id,
        layerIndex: layer.index
    };
}

function resolveEffectOnLayer(layer, args) {
    var effectsGroup = layer.property("Effects");
    if (!effectsGroup) {
        throw new Error("Layer has no Effects group");
    }

    var effect = null;

    if (args.effectIndex !== undefined && args.effectIndex !== null) {
        effect = effectsGroup.property(args.effectIndex);
    }

    if (!effect && args.effectName) {
        effect = findPropertyByNameOrMatchName(effectsGroup, args.effectName);
    }

    if (!effect && args.effectMatchName) {
        effect = findPropertyByNameOrMatchName(effectsGroup, args.effectMatchName);
    }

    if (!effect) {
        throw new Error("Effect not found on layer. Provide effectIndex, effectName, or effectMatchName.");
    }

    return effect;
}

function listLayerEffects(args) {
    try {
        var resolved = resolveCompAndLayer(args || {});
        var layer = resolved.layer;
        var effectsGroup = layer.property("Effects");
        var includeProperties = !!args.includeProperties;
        var includeValues = !!args.includeValues;
        var maxDepth = args.maxDepth || 2;

        var effects = [];
        if (effectsGroup && effectsGroup.numProperties) {
            for (var i = 1; i <= effectsGroup.numProperties; i++) {
                var effect = effectsGroup.property(i);
                var effectInfo = {
                    index: effect.propertyIndex,
                    name: effect.name,
                    matchName: effect.matchName,
                    enabled: effect.enabled
                };

                if (includeProperties) {
                    effectInfo.properties = [];
                    for (var j = 1; j <= effect.numProperties; j++) {
                        var child = effect.property(j);
                        effectInfo.properties.push(serializeEffectProperty(child, includeValues, 1, maxDepth));
                    }
                }

                effects.push(effectInfo);
            }
        }

        return JSON.stringify({
            status: "success",
            composition: {
                name: resolved.comp.name,
                id: resolved.comp.id
            },
            layer: {
                name: layer.name,
                index: resolved.layer.index
            },
            effectCount: effects.length,
            effects: effects
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}

function listAvailableEffects(args) {
    try {
        var params = args || {};
        var query = params.query ? String(params.query).toLowerCase() : "";
        var includeObsolete = !!params.includeObsolete;
        var maxResults = (params.maxResults !== undefined && params.maxResults !== null)
            ? Number(params.maxResults)
            : 5000;

        if (!app.effects) {
            throw new Error("After Effects app.effects API is not available in this version.");
        }

        var effectsCollection = app.effects;
        var collectionCount = 0;
        if (effectsCollection.length !== undefined && effectsCollection.length !== null) {
            collectionCount = Number(effectsCollection.length);
        } else if (effectsCollection.numEffects !== undefined && effectsCollection.numEffects !== null) {
            collectionCount = Number(effectsCollection.numEffects);
        }

        var effects = [];
        for (var i = 0; i < collectionCount; i++) {
            var effectObj = null;
            try {
                effectObj = effectsCollection[i];
            } catch (e1) {
                effectObj = null;
            }
            if (!effectObj && effectsCollection.effect) {
                try {
                    effectObj = effectsCollection.effect(i + 1);
                } catch (e2) {
                    effectObj = null;
                }
            }
            if (!effectObj) {
                continue;
            }

            var name = "";
            var matchName = "";
            var category = "";
            var isObsolete = false;

            try { name = effectObj.displayName || effectObj.name || ""; } catch (e3) {}
            try { matchName = effectObj.matchName || ""; } catch (e4) {}
            try { category = effectObj.category || ""; } catch (e5) {}
            try { isObsolete = !!effectObj.isObsolete; } catch (e6) {}

            if (!includeObsolete && isObsolete) {
                continue;
            }

            if (query) {
                var haystack = (String(name) + " " + String(matchName) + " " + String(category)).toLowerCase();
                if (haystack.indexOf(query) === -1) {
                    continue;
                }
            }

            effects.push({
                index: i,
                name: name,
                matchName: matchName,
                category: category,
                isObsolete: isObsolete
            });

            if (effects.length >= maxResults) {
                break;
            }
        }

        return JSON.stringify({
            status: "success",
            query: query || null,
            includeObsolete: includeObsolete,
            returnedCount: effects.length,
            totalScanned: collectionCount,
            effects: effects
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}

function getInterpolationTypeByName(name) {
    if (!name) {
        return null;
    }

    var normalized = String(name).toLowerCase();
    if (normalized === "linear") {
        return KeyframeInterpolationType.LINEAR;
    }
    if (normalized === "bezier") {
        return KeyframeInterpolationType.BEZIER;
    }
    if (normalized === "hold") {
        return KeyframeInterpolationType.HOLD;
    }

    return null;
}

// Number of KeyframeEase objects After Effects expects: 2 for TwoD, 3 for ThreeD,
// and 1 for everything else, including spatial properties (Position) and colors.
function getPropertyDimensionCount(property) {
    try {
        if (property.propertyValueType === PropertyValueType.TwoD) {
            return 2;
        }
        if (property.propertyValueType === PropertyValueType.ThreeD) {
            return 3;
        }
    } catch (e) {}
    return 1;
}

function findKeyIndexAtTime(property, timeInSeconds) {
    var epsilon = 0.0001;
    for (var i = 1; i <= property.numKeys; i++) {
        if (Math.abs(property.keyTime(i) - timeInSeconds) <= epsilon) {
            return i;
        }
    }
    return -1;
}

function buildEaseArray(dimensionCount, speed, influence) {
    var easeArray = [];
    var resolvedSpeed = (speed !== undefined && speed !== null) ? Number(speed) : 0;
    var resolvedInfluence = (influence !== undefined && influence !== null) ? Number(influence) : 33.333;

    for (var i = 0; i < dimensionCount; i++) {
        easeArray.push(new KeyframeEase(resolvedSpeed, resolvedInfluence));
    }

    return easeArray;
}

function buildEaseArrayFromSpec(dimensionCount, spec, fallbackSpeed, fallbackInfluence) {
    if (spec instanceof Array) {
        var result = [];
        for (var i = 0; i < dimensionCount; i++) {
            var item = spec[i] || spec[spec.length - 1] || {};
            var itemSpeed = (item.speed !== undefined && item.speed !== null) ? Number(item.speed) : fallbackSpeed;
            var itemInfluence = (item.influence !== undefined && item.influence !== null) ? Number(item.influence) : fallbackInfluence;
            result.push(new KeyframeEase(itemSpeed, itemInfluence));
        }
        return result;
    }

    var speed = spec && spec.speed;
    var influence = spec && spec.influence;
    return buildEaseArray(
        dimensionCount,
        (speed !== undefined && speed !== null) ? speed : fallbackSpeed,
        (influence !== undefined && influence !== null) ? influence : fallbackInfluence
    );
}

function getKeyframeOptionsFromArgs(args) {
    var options = args.keyframeOptions || {};


    if (args.easyEase !== undefined) {
        options.easyEase = args.easyEase;
    }
    if (args.interpolationIn !== undefined) {
        options.interpolationIn = args.interpolationIn;
    }
    if (args.interpolationOut !== undefined) {
        options.interpolationOut = args.interpolationOut;
    }
    if (args.temporalContinuous !== undefined) {
        options.temporalContinuous = args.temporalContinuous;
    }
    if (args.temporalAutoBezier !== undefined) {
        options.temporalAutoBezier = args.temporalAutoBezier;
    }
    if (args.roving !== undefined) {
        options.roving = args.roving;
    }
    if (args.easeIn !== undefined) {
        options.easeIn = args.easeIn;
    }
    if (args.easeOut !== undefined) {
        options.easeOut = args.easeOut;
    }
    if (args.spatialTangentsIn !== undefined) {
        options.spatialTangentsIn = args.spatialTangentsIn;
    }
    if (args.spatialTangentsOut !== undefined) {
        options.spatialTangentsOut = args.spatialTangentsOut;
    }
    if (args.spatialContinuous !== undefined) {
        options.spatialContinuous = args.spatialContinuous;
    }
    if (args.spatialAutoBezier !== undefined) {
        options.spatialAutoBezier = args.spatialAutoBezier;
    }

    return options;
}

function applyKeyframeGraphOptions(property, keyIndex, options) {
    if (!options) {
        return;
    }

    var dimensionCount = getPropertyDimensionCount(property);

    if (options.easyEase) {
        var easyInfluence = (options.easyEaseInfluence !== undefined && options.easyEaseInfluence !== null)
            ? Number(options.easyEaseInfluence)
            : 33.333;
        var easyIn = buildEaseArray(dimensionCount, 0, easyInfluence);
        var easyOut = buildEaseArray(dimensionCount, 0, easyInfluence);
        property.setTemporalEaseAtKey(keyIndex, easyIn, easyOut);
    }

    if (options.easeIn || options.easeOut) {
        var inEase = buildEaseArrayFromSpec(dimensionCount, options.easeIn, 0, 33.333);
        var outEase = buildEaseArrayFromSpec(dimensionCount, options.easeOut, 0, 33.333);
        property.setTemporalEaseAtKey(keyIndex, inEase, outEase);
    }

    var inInterpolation = getInterpolationTypeByName(options.interpolationIn);
    var outInterpolation = getInterpolationTypeByName(options.interpolationOut);
    if (inInterpolation || outInterpolation) {
        if (!inInterpolation) {
            inInterpolation = property.keyInInterpolationType(keyIndex);
        }
        if (!outInterpolation) {
            outInterpolation = property.keyOutInterpolationType(keyIndex);
        }
        property.setInterpolationTypeAtKey(keyIndex, inInterpolation, outInterpolation);
    }

    if (options.temporalContinuous !== undefined) {
        property.setTemporalContinuousAtKey(keyIndex, !!options.temporalContinuous);
    }

    if (options.temporalAutoBezier !== undefined) {
        property.setTemporalAutoBezierAtKey(keyIndex, !!options.temporalAutoBezier);
    }

    if (options.roving !== undefined) {
        try {
            property.setRovingAtKey(keyIndex, !!options.roving);
        } catch (e) {

        }
    }

    if (options.spatialTangentsIn !== undefined || options.spatialTangentsOut !== undefined) {
        try {
            var inTangent = options.spatialTangentsIn;
            var outTangent = options.spatialTangentsOut;
            if (inTangent === undefined || inTangent === null) {
                inTangent = property.keyInSpatialTangent(keyIndex);
            }
            if (outTangent === undefined || outTangent === null) {
                outTangent = property.keyOutSpatialTangent(keyIndex);
            }
            property.setSpatialTangentsAtKey(keyIndex, inTangent, outTangent);
        } catch (e) {

        }
    }

    if (options.spatialContinuous !== undefined) {
        try {
            property.setSpatialContinuousAtKey(keyIndex, !!options.spatialContinuous);
        } catch (e) {

        }
    }

    if (options.spatialAutoBezier !== undefined) {
        try {
            property.setSpatialAutoBezierAtKey(keyIndex, !!options.spatialAutoBezier);
        } catch (e) {

        }
    }
}

function setEffectProperty(args) {
    try {
        var resolved = resolveCompAndLayer(args || {});
        var effect = resolveEffectOnLayer(resolved.layer, args || {});
        var propertyPath = normalizePropertyPath(args.propertyPath);
        var targetProperty = null;

        if (propertyPath.length > 0) {
            targetProperty = resolvePropertyPath(effect, propertyPath);
        }

        if (!targetProperty && args.propertyName) {
            targetProperty = findPropertyByNameOrMatchName(effect, args.propertyName);
        }

        if (!targetProperty && args.propertyIndex !== undefined && args.propertyIndex !== null) {
            targetProperty = effect.property(args.propertyIndex);
        }

        if (!targetProperty) {
            throw new Error("Target effect property not found. Provide propertyPath, propertyName, or propertyIndex.");
        }

        var previousValue = readPropertyValue(targetProperty);

        if (args.expressionString !== undefined && args.expressionString !== null) {
            if (!targetProperty.canSetExpression) {
                throw new Error("Property '" + targetProperty.name + "' does not support expressions.");
            }
            targetProperty.expression = args.expressionString;
        }

        var keyframeIndex = (args.keyframeIndex !== undefined && args.keyframeIndex !== null)
            ? Number(args.keyframeIndex)
            : -1;
        var keyframeApplied = false;

        if (args.value !== undefined) {
            if (args.timeInSeconds !== undefined && args.timeInSeconds !== null) {
                if (!targetProperty.canVaryOverTime) {
                    throw new Error("Property '" + targetProperty.name + "' cannot be keyframed.");
                }
                targetProperty.setValueAtTime(args.timeInSeconds, coerceScriptValue(args.value));
            } else if (keyframeIndex > 0 && targetProperty.setValueAtKey) {
                targetProperty.setValueAtKey(keyframeIndex, coerceScriptValue(args.value));
            } else if (targetProperty.setValue) {
                targetProperty.setValue(coerceScriptValue(args.value));
            } else {
                throw new Error("Property '" + targetProperty.name + "' is not directly writable.");
            }
        }

        if (args.timeInSeconds !== undefined && args.timeInSeconds !== null) {
            keyframeIndex = findKeyIndexAtTime(targetProperty, args.timeInSeconds);
            if (keyframeIndex < 0) {
                throw new Error("Could not find keyframe at the requested time after update.");
            }
        }

        var graphOptions = getKeyframeOptionsFromArgs(args);
        var hasGraphOptions = false;
        for (var graphKey in graphOptions) {
            if (graphOptions.hasOwnProperty(graphKey)) {
                hasGraphOptions = true;
                break;
            }
        }

        if (keyframeIndex > 0 && (hasGraphOptions || (args.timeInSeconds !== undefined && args.timeInSeconds !== null))) {
            applyKeyframeGraphOptions(targetProperty, keyframeIndex, graphOptions);
            keyframeApplied = true;
        }

        var effectExpr = expressionStatus(targetProperty, resolved.comp);
        if (effectExpr && effectExpr.error) {
            return JSON.stringify({ status: "error", expressionError: effectExpr.error, message: "Expression was set on '" + targetProperty.name + "' but After Effects reports an error: " + effectExpr.error });
        }

        return JSON.stringify({
            status: "success",
            message: "Effect property updated successfully",
            composition: {
                name: resolved.comp.name,
                id: resolved.comp.id
            },
            layer: {
                name: resolved.layer.name,
                index: resolved.layer.index
            },
            effect: {
                index: effect.propertyIndex,
                name: effect.name,
                matchName: effect.matchName
            },
            property: {
                name: targetProperty.name,
                matchName: targetProperty.matchName,
                index: targetProperty.propertyIndex,
                previousValue: previousValue,
                currentValue: readPropertyValue(targetProperty),
                expressionEnabled: targetProperty.canSetExpression ? (targetProperty.expression !== "") : false,
                keyframeApplied: keyframeApplied,
                keyframeIndex: keyframeIndex
            },
            keyframeTimeInSeconds: (args.timeInSeconds !== undefined && args.timeInSeconds !== null) ? args.timeInSeconds : null
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}

function setEffectKeyframe(args) {
    if ((args.timeInSeconds === undefined || args.timeInSeconds === null) &&
        (args.keyframeIndex === undefined || args.keyframeIndex === null)) {
        return JSON.stringify({
            status: "error",
            message: "timeInSeconds or keyframeIndex is required for setEffectKeyframe"
        }, null, 2);
    }

    if (args.value === undefined) {
        return JSON.stringify({
            status: "error",
            message: "value is required for setEffectKeyframe"
        }, null, 2);
    }

    return setEffectProperty(args);
}

function applyLayerPreset(args) {
    try {
        var resolved = resolveCompAndLayer(args || {});
        var presetPath = args.presetPath;

        if (!presetPath) {
            throw new Error("presetPath is required.");
        }

        var presetFile = new File(presetPath);
        if (!presetFile.exists) {
            throw new Error("Preset file not found: " + presetPath);
        }

        resolved.layer.applyPreset(presetFile);

        return JSON.stringify({
            status: "success",
            message: "Preset applied successfully",
            composition: {
                name: resolved.comp.name,
                id: resolved.comp.id
            },
            layer: {
                name: resolved.layer.name,
                index: resolved.layer.index
            },
            presetPath: presetFile.fsName
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}

function createAdjustmentLayer(args) {
    try {
        var params = args || {};
        var name = params.name || "Adjustment Layer";
        var position = params.position;
        var size = params.size;
        var startTime = params.startTime || 0;
        var duration = params.duration || 5;

        var comp = resolveComp(params);

        if (!size) {
            size = [comp.width, comp.height];
        }

        if (!position) {
            position = [comp.width / 2, comp.height / 2];
        }

        var adjustmentLayer = comp.layers.addSolid([0, 0, 0], name, size[0], size[1], 1);
        adjustmentLayer.adjustmentLayer = true;
        adjustmentLayer.property("Position").setValue(position);
        adjustmentLayer.startTime = startTime;
        if (duration > 0) {
            adjustmentLayer.outPoint = startTime + duration;
        }

        return JSON.stringify({
            status: "success",
            message: "Adjustment layer created successfully",
            layer: {
                name: adjustmentLayer.name,
                index: adjustmentLayer.index,
                type: "adjustment",
                inPoint: adjustmentLayer.inPoint,
                outPoint: adjustmentLayer.outPoint,
                position: adjustmentLayer.property("Position").value,
                isAdjustment: adjustmentLayer.adjustmentLayer
            }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}

function centerLayers(args) {
    try {
        var params = args || {};
        var comp = resolveComp(params);
        var centerX = comp.width / 2;
        var centerY = comp.height / 2;
        var centered = [];

        function centerOneLayer(layer) {
            if (!layer) {
                return;
            }
            var positionProp = layer.property("Transform").property("Position");
            if (!positionProp || !positionProp.setValue) {
                return;
            }

            var current = positionProp.value;
            var nextValue = null;
            if (current instanceof Array && current.length >= 3) {
                nextValue = [centerX, centerY, current[2]];
            } else {
                nextValue = [centerX, centerY];
            }
            positionProp.setValue(nextValue);

            centered.push({
                index: layer.index,
                name: layer.name,
                position: nextValue
            });
        }

        if (params.allLayers) {
            for (var i = 1; i <= comp.numLayers; i++) {
                centerOneLayer(comp.layer(i));
            }
        } else if (params.selectedOnly) {
            var selected = comp.selectedLayers || [];
            for (var j = 0; j < selected.length; j++) {
                centerOneLayer(selected[j]);
            }
        } else {
            centerOneLayer(resolveLayer(comp, params, true));
        }

        return JSON.stringify({
            status: "success",
            message: "Layer centering completed",
            composition: {
                id: comp.id,
                name: comp.name,
                center: [centerX, centerY]
            },
            centeredCount: centered.length,
            centeredLayers: centered
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}

function getLayerClipFrames(args) {
    try {
        var params = args || {};
        var comp = resolveComp(params);

        var layer = resolveLayer(comp, params, true);

        var frameDuration = comp.frameDuration;
        function toFrameNumber(timeValue) {
            return Math.round(timeValue / frameDuration);
        }

        var clipStartTime = layer.inPoint;
        var clipEndTime = layer.outPoint;
        var layerStartTime = layer.startTime;
        var sourceStartTime = layer.inPoint - layer.startTime;
        var sourceEndTime = layer.outPoint - layer.startTime;

        return JSON.stringify({
            status: "success",
            composition: {
                id: comp.id,
                name: comp.name,
                frameRate: comp.frameRate,
                frameDuration: frameDuration
            },
            layer: {
                name: layer.name,
                index: layer.index,
                sourceName: layer.source ? layer.source.name : null,
                startTimeSeconds: layerStartTime,
                startFrame: toFrameNumber(layerStartTime),
                clipStartTimeSeconds: clipStartTime,
                clipStartFrame: toFrameNumber(clipStartTime),
                clipEndTimeSeconds: clipEndTime,
                clipEndFrame: toFrameNumber(clipEndTime),
                sourceStartTimeSeconds: sourceStartTime,
                sourceStartFrame: toFrameNumber(sourceStartTime),
                sourceEndTimeSeconds: sourceEndTime,
                sourceEndFrame: toFrameNumber(sourceEndTime),
                durationSeconds: clipEndTime - clipStartTime,
                durationFrames: toFrameNumber(clipEndTime - clipStartTime)
            }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}

function getLayerAudioInfo(args) {
    try {
        var params = args || {};
        var comp = resolveComp(params);

        var layer = resolveLayer(comp, params, true);

        var hasAudio = layer.hasAudio || false;
        var audioEnabled = layer.audioEnabled || false;
        var sourceInfo = null;
        var sourceFilePath = null;

        if (layer.source) {
            var src = layer.source;
            sourceInfo = {
                name: src.name,
                hasAudio: src.hasAudio || false,
                audioChannels: src.audioChannels || 0,
                audioSampleRate: src.audioSampleRate || 0,
                audioDuration: src.audioDuration || 0
            };
            if (src.file) {
                sourceFilePath = src.file.fsName;
            }
        }

        var audioLevelsValue = null;
        var audioLevelsKeyframes = [];
        try {
            var audioGroup = layer.property("Audio");
            if (audioGroup) {
                var levProp = null;
                try { levProp = audioGroup.property("Audio Levels"); } catch (e) {}
                if (!levProp) {
                    for (var j = 1; j <= audioGroup.numProperties; j++) {
                        var ap = audioGroup.property(j);
                        if (ap.matchName === "ADBE Audio Levels" || ap.name === "Audio Levels") {
                            levProp = ap; break;
                        }
                    }
                }
                if (levProp) {
                    audioLevelsValue = levProp.value;
                    for (var k = 1; k <= levProp.numKeys; k++) {
                        audioLevelsKeyframes.push({
                            index: k,
                            timeInSeconds: levProp.keyTime(k),
                            value: levProp.keyValue(k)
                        });
                    }
                }
            }
        } catch (e) {}

        var existingMarkers = [];
        try {
            var markerProp = layer.property("Marker");
            if (markerProp) {
                for (var m = 1; m <= markerProp.numKeys; m++) {
                    var mv = markerProp.keyValue(m);
                    existingMarkers.push({
                        index: m,
                        timeInSeconds: markerProp.keyTime(m),
                        comment: mv.comment,
                        duration: mv.duration,
                        label: mv.label
                    });
                }
            }
        } catch (e) {}

        return JSON.stringify({
            status: "success",
            composition: { id: comp.id, name: comp.name, frameRate: comp.frameRate },
            layer: {
                name: layer.name,
                index: layer.index,
                hasAudio: hasAudio,
                audioEnabled: audioEnabled,
                inPoint: layer.inPoint,
                outPoint: layer.outPoint
            },
            source: sourceInfo,
            sourceFilePath: sourceFilePath,
            audioLevels: { currentValue: audioLevelsValue, keyframes: audioLevelsKeyframes },
            existingMarkers: existingMarkers
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}

function addMarkersFromArray(args) {
    try {
        var params = args || {};
        var comp = resolveComp(params);

        var markers = params.markers;
        if (!markers || !(markers instanceof Array) || markers.length === 0) {
            throw new Error("markers must be a non-empty array of {timeInSeconds, comment?, duration?, label?} objects.");
        }

        var markerType = params.markerType || "layer";
        var layer = null;

        if (markerType === "layer") {
            layer = resolveLayer(comp, params, false);
            if (!layer) {
                throw new Error("Provide layerId, layerName or layerIndex for layer markers, or set markerType to 'comp'.");
            }
        }

        var added = [];
        var errors = [];

        for (var j = 0; j < markers.length; j++) {
            try {
                var spec = markers[j];
                var timeInSeconds = Number(spec.timeInSeconds);
                var mv = new MarkerValue(spec.comment || "");
                mv.duration = (spec.duration !== undefined && spec.duration !== null) ? Number(spec.duration) : 0;
                if (spec.chapter)  { mv.chapter = spec.chapter; }
                if (spec.url)      { mv.url     = spec.url;     }
                if (spec.label !== undefined && spec.label !== null) { mv.label = Number(spec.label); }

                if (markerType === "comp") {
                    comp.markerProperty.setValueAtTime(timeInSeconds, mv);
                } else {
                    layer.property("Marker").setValueAtTime(timeInSeconds, mv);
                }
                added.push({ timeInSeconds: timeInSeconds, comment: spec.comment || "" });
            } catch (e) {
                errors.push({ index: j, timeInSeconds: markers[j].timeInSeconds, error: e.toString() });
            }
        }

        return JSON.stringify({
            status: "success",
            message: "Bulk marker insertion complete",
            addedCount: added.length,
            errorCount: errors.length,
            added: added,
            errors: errors,
            composition: { id: comp.id, name: comp.name },
            layer: layer ? { name: layer.name, index: layer.index } : null
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}

function addMarker(args) {
    try {
        var params = args || {};
        var comp = resolveComp(params);

        var timeInSeconds = (params.timeInSeconds !== undefined && params.timeInSeconds !== null)
            ? Number(params.timeInSeconds)
            : comp.time;

        var comment  = params.comment  || "";
        var chapter  = params.chapter  || "";
        var url      = params.url      || "";
        var duration = (params.duration !== undefined && params.duration !== null) ? Number(params.duration) : 0;
        var label    = (params.label   !== undefined && params.label   !== null) ? Number(params.label)   : 0;

        var markerVal = new MarkerValue(comment);
        markerVal.duration = duration;
        if (chapter)  { markerVal.chapter    = chapter;  }
        if (url)      { markerVal.url        = url;      }
        if (label)    { markerVal.label      = label;    }

        var markerType = params.markerType || "layer";

        if (markerType === "comp") {
            comp.markerProperty.setValueAtTime(timeInSeconds, markerVal);
            return JSON.stringify({
                status: "success",
                message: "Composition marker added",
                composition: { id: comp.id, name: comp.name },
                marker: { timeInSeconds: timeInSeconds, comment: comment, duration: duration, label: label }
            }, null, 2);
        }


        var layer = resolveLayer(comp, params, false);
        if (!layer) {
            throw new Error("Provide layerId, layerName or layerIndex for a layer marker, or set markerType to 'comp'.");
        }

        var markerProp = layer.property("Marker");
        if (!markerProp) { throw new Error("Layer '" + layer.name + "' does not support markers."); }
        markerProp.setValueAtTime(timeInSeconds, markerVal);

        return JSON.stringify({
            status: "success",
            message: "Layer marker added",
            composition: { id: comp.id, name: comp.name },
            layer: { name: layer.name, index: layer.index },
            marker: { timeInSeconds: timeInSeconds, comment: comment, duration: duration, label: label }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}

function setLayerAudioLevels(args) {
    try {
        var resolved = resolveCompAndLayer(args || {});
        var layer = resolved.layer;

        var audioGroup = layer.property("Audio");
        if (!audioGroup) {
            throw new Error("Layer '" + layer.name + "' has no Audio property. Ensure it is an audio or AV layer.");
        }


        var audioLevelsProp = null;
        try { audioLevelsProp = audioGroup.property("Audio Levels"); } catch (e) {}
        if (!audioLevelsProp) {
            for (var i = 1; i <= audioGroup.numProperties; i++) {
                var p = audioGroup.property(i);
                if (p.matchName === "ADBE Audio Levels" || p.name === "Audio Levels") {
                    audioLevelsProp = p;
                    break;
                }
            }
        }
        if (!audioLevelsProp) {
            throw new Error("Audio Levels property not found on layer '" + layer.name + "'.");
        }

        var level      = (args.level      !== undefined && args.level      !== null) ? Number(args.level)      : null;
        var leftLevel  = (args.leftLevel  !== undefined && args.leftLevel  !== null) ? Number(args.leftLevel)  : level;
        var rightLevel = (args.rightLevel !== undefined && args.rightLevel !== null) ? Number(args.rightLevel) : level;

        if (leftLevel === null && rightLevel === null) {
            throw new Error("Provide level (both channels), leftLevel, or rightLevel in dB.");
        }
        if (leftLevel  === null) { leftLevel  = rightLevel; }
        if (rightLevel === null) { rightLevel = leftLevel;  }

        var levelsValue = [leftLevel, rightLevel];

        if (args.timeInSeconds !== undefined && args.timeInSeconds !== null) {
            if (!audioLevelsProp.canVaryOverTime) {
                throw new Error("Audio Levels property cannot be keyframed on this layer.");
            }
            audioLevelsProp.setValueAtTime(Number(args.timeInSeconds), levelsValue);
        } else {
            audioLevelsProp.setValue(levelsValue);
        }

        return JSON.stringify({
            status: "success",
            message: "Audio levels set successfully",
            composition: { name: resolved.comp.name, id: resolved.comp.id },
            layer: { name: layer.name, index: layer.index },
            audioLevels: {
                left: leftLevel,
                right: rightLevel,
                timeInSeconds: (args.timeInSeconds !== undefined && args.timeInSeconds !== null) ? Number(args.timeInSeconds) : null
            }
        }, null, 2);
    } catch (error) {
        return JSON.stringify({ status: "error", message: error.toString() }, null, 2);
    }
}

function removeLayerEffect(args) {
    try {
        var resolved = resolveCompAndLayer(args || {});
        var effectsGroup = resolved.layer.property("Effects");

        if (!effectsGroup || effectsGroup.numProperties === 0) {
            return JSON.stringify({
                status: "success",
                message: "Layer has no effects to remove",
                removedCount: 0
            }, null, 2);
        }

        var removeAll = !!args.removeAll;
        var removedEffects = [];

        if (removeAll) {
            for (var i = effectsGroup.numProperties; i >= 1; i--) {
                var current = effectsGroup.property(i);
                removedEffects.push({
                    index: current.propertyIndex,
                    name: current.name,
                    matchName: current.matchName
                });
                current.remove();
            }
        } else {
            var effect = resolveEffectOnLayer(resolved.layer, args || {});
            removedEffects.push({
                index: effect.propertyIndex,
                name: effect.name,
                matchName: effect.matchName
            });
            effect.remove();
        }

        return JSON.stringify({
            status: "success",
            message: "Effect removal completed",
            composition: {
                name: resolved.comp.name,
                id: resolved.comp.id
            },
            layer: {
                name: resolved.layer.name,
                index: resolved.layer.index
            },
            removedCount: removedEffects.length,
            removedEffects: removedEffects
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}


// Some matchNames differ from the effect display name (Glow is "ADBE Glo2", Directional Blur is "ADBE Motion Blur").
var EFFECT_FALLBACKS = {
    "ADBE Glow": ["ADBE Glo2", "Glow"],
    "ADBE Glo2": ["Glow"],
    "ADBE Directional Blur": ["ADBE Motion Blur", "Directional Blur"],
    "ADBE Motion Blur": ["Directional Blur"]
};

function addEffectWithFallbacks(layer, identifier) {
    var effectsGroup = layer.property("ADBE Effect Parade");
    var candidates = [identifier].concat(EFFECT_FALLBACKS[identifier] || []);
    for (var i = 0; i < candidates.length; i++) {
        try {
            if (effectsGroup.canAddProperty(candidates[i])) {
                return effectsGroup.addProperty(candidates[i]);
            }
        } catch (e) {}
    }
    throw new Error("Could not add effect " + identifier + " (tried: " + candidates.join(", ") + ").");
}

function applyEffectTemplate(args) {
    try {

        var templateName = args.templateName;
        var customSettings = args.customSettings || {};

        if (!templateName) {
            throw new Error("You must specify a templateName");
        }


        var comp = resolveComp(args);
        var layer = resolveLayer(comp, args, true);


        var templates = {

            "gaussian-blur": {
                effectMatchName: "ADBE Gaussian Blur 2",
                settings: {
                    "Blurriness": customSettings.blurriness || 20
                }
            },
            "directional-blur": {
                effectMatchName: "ADBE Directional Blur",
                settings: {
                    "Direction": customSettings.direction || 0,
                    "Blur Length": customSettings.length || 10
                }
            },


            "color-balance": {
                effectMatchName: "ADBE Color Balance (HLS)",
                settings: {
                    "Hue": customSettings.hue || 0,
                    "Lightness": customSettings.lightness || 0,
                    "Saturation": customSettings.saturation || 0
                }
            },
            "brightness-contrast": {
                effectMatchName: "ADBE Brightness & Contrast 2",
                settings: {
                    "Brightness": customSettings.brightness || 0,
                    "Contrast": customSettings.contrast || 0,
                    "Use Legacy": false
                }
            },
            "curves": {
                effectMatchName: "ADBE CurvesCustom",

            },


            "glow": {
                effectMatchName: "ADBE Glow",
                settings: {
                    "Glow Threshold": customSettings.threshold || 50,
                    "Glow Radius": customSettings.radius || 15,
                    "Glow Intensity": customSettings.intensity || 1
                }
            },
            "drop-shadow": {
                effectMatchName: "ADBE Drop Shadow",
                settings: {
                    "Shadow Color": customSettings.color || [0, 0, 0, 1],
                    "Opacity": customSettings.opacity || 50,
                    "Direction": customSettings.direction || 135,
                    "Distance": customSettings.distance || 10,
                    "Softness": customSettings.softness || 10
                }
            },


            "cinematic-look": {
                effects: [
                    {
                        effectMatchName: "ADBE CurvesCustom",
                        settings: {}
                    },
                    {
                        effectMatchName: "ADBE Vibrance",
                        settings: {
                            "Vibrance": 15,
                            "Saturation": -5
                        }
                    }
                ]
            },
            "text-pop": {
                effects: [
                    {
                        effectMatchName: "ADBE Drop Shadow",
                        settings: {
                            "Shadow Color": [0, 0, 0, 1],
                            "Opacity": 75,
                            "Distance": 5,
                            "Softness": 10
                        }
                    },
                    {
                        effectMatchName: "ADBE Glow",
                        settings: {
                            "Glow Threshold": 50,
                            "Glow Radius": 10,
                            "Glow Intensity": 1.5
                        }
                    }
                ]
            }
        };


        var template = templates[templateName];
        if (!template) {
            var templateNames = [];
            for (var templateKey in templates) {
                if (templates.hasOwnProperty(templateKey)) {
                    templateNames.push(templateKey);
                }
            }
            var availableTemplates = templateNames.join(", ");
            throw new Error("Template '" + templateName + "' not found. Available templates: " + availableTemplates);
        }

        var appliedEffects = [];


        if (template.effectMatchName) {

            var effect = addEffectWithFallbacks(layer, template.effectMatchName);


            for (var propName in template.settings) {
                try {
                    var property = effect.property(propName);
                    if (property) {
                        property.setValue(template.settings[propName]);
                    }
                } catch (e) {
                    $.writeln("Warning: Could not set " + propName + " on effect " + effect.name + ": " + e);
                }
            }

            appliedEffects.push({
                name: effect.name,
                matchName: effect.matchName
            });
        } else if (template.effects) {

            for (var i = 0; i < template.effects.length; i++) {
                var effectData = template.effects[i];
                var effect = addEffectWithFallbacks(layer, effectData.effectMatchName);


                for (var propName in effectData.settings) {
                    try {
                        var property = effect.property(propName);
                        if (property) {
                            property.setValue(effectData.settings[propName]);
                        }
                    } catch (e) {
                        $.writeln("Warning: Could not set " + propName + " on effect " + effect.name + ": " + e);
                    }
                }

                appliedEffects.push({
                    name: effect.name,
                    matchName: effect.matchName
                });
            }
        }

        return JSON.stringify({
            status: "success",
            message: "Effect template '" + templateName + "' applied successfully",
            appliedEffects: appliedEffects,
            layer: layerSummary(layer),
            composition: compSummary(comp)
        }, null, 2);
    } catch (error) {
        return JSON.stringify({
            status: "error",
            message: error.toString()
        }, null, 2);
    }
}




function bridgeTestEffects(args) {
    try {
        var target = resolveCompAndLayer(args || {});
        var address = { compId: target.comp.id, layerIndex: target.layer.index };


        var blurRes = JSON.parse(applyEffect({
            compId: address.compId,
            layerIndex: address.layerIndex,
            effectMatchName: "ADBE Gaussian Blur 2",
            effectSettings: { "Blurriness": 5 }
        }));


        var shadowRes = JSON.parse(applyEffectTemplate({
            compId: address.compId,
            layerIndex: address.layerIndex,
            templateName: "drop-shadow"
        }));

        return JSON.stringify({
            status: "success",
            message: "Bridge test effects applied.",
            results: [blurRes, shadowRes]
        }, null, 2);
    } catch (e) {
        return JSON.stringify({ status: "error", message: e.toString() }, null, 2);
    }
}


if (typeof JSON === "undefined") {
    JSON = {};
}
if (typeof JSON.parse !== "function") {
    JSON.parse = function (text) {

        return eval("(" + text + ")");
    };
}
if (typeof JSON.stringify !== "function") {
    (function () {
        function esc(str) {
            return (str + "")
                .replace(/\\/g, "\\\\")
                .replace(/"/g, '\\"')
                .replace(/\n/g, "\\n")
                .replace(/\r/g, "\\r")
                .replace(/\t/g, "\\t");
        }
        function toJSON(val) {
            if (val === null) return "null";
            var t = typeof val;
            if (t === "number" || t === "boolean") return String(val);
            if (t === "string") return '"' + esc(val) + '"';
            if (val instanceof Array) {
                var a = [];
                for (var i = 0; i < val.length; i++) a.push(toJSON(val[i]));
                return "[" + a.join(",") + "]";
            }
            if (t === "object") {
                var props = [];
                for (var k in val) {
                    if (val.hasOwnProperty(k) && typeof val[k] !== "function" && typeof val[k] !== "undefined") {
                        props.push('"' + esc(k) + '":' + toJSON(val[k]));
                    }
                }
                return "{" + props.join(",") + "}";
            }
            return "null";
        }
        JSON.stringify = function (value, _replacer, _space) {
            return toJSON(value);
        };
    })();
}
var BRIDGE_VERSION = "2.1.0";
var checkInterval = 500;
var isChecking = false;
var lastRequestId = null;
var STALE_COMMAND_MS = 120000;

// Commands that never change the project: they run without an undo group.
var READ_ONLY_COMMANDS = {
    ping: true,
    getProjectInfo: true,
    listCompositions: true,
    getLayerInfo: true,
    listLayerEffects: true,
    listAvailableEffects: true,
    getLayerClipFrames: true,
    getLayerAudioInfo: true,
    renderFramePreview: true,
    getProperties: true,
    getKeyframes: true,
    getSelection: true,
    findExpressionErrors: true,
    describeComp: true,
    exportAnimation: true,
    getAttributes: true,
    listFonts: true,
    getRenderQueue: true,
    renderFrames: true,
    getMediaSource: true
};

function getBridgeFolder() {
    var bridgeFolder = new Folder(Folder.myDocuments.fsName + "/ae-mcp-bridge");
    if (!bridgeFolder.exists) {
        bridgeFolder.create();
    }
    return bridgeFolder;
}

function getCommandFilePath() {
    return getBridgeFolder().fsName + "/ae_command.json";
}

function getResultFilePath() {
    return getBridgeFolder().fsName + "/ae_mcp_result.json";
}

function readTextFile(path) {
    var f = new File(path);
    if (!f.exists) {
        return null;
    }
    f.encoding = "UTF-8";
    if (!f.open("r")) {
        return null;
    }
    var content = f.read();
    f.close();
    return content;
}

// Write to a temp file and rename it over the target, so readers never see a half-written file.
function writeTextFileAtomic(path, text) {
    var tmp = new File(path + ".tmp");
    tmp.encoding = "UTF-8";
    if (!tmp.open("w")) {
        throw new Error("Cannot open " + tmp.fsName + " for writing. Check 'Allow Scripts to Write Files and Access Network'.");
    }
    tmp.write(text);
    tmp.close();

    var target = new File(path);
    if (target.exists) {
        target.remove();
    }
    if (tmp.rename(target.name)) {
        return;
    }

    // Rename can fail if another process holds the target open; fall back to a direct write.
    target = new File(path);
    target.encoding = "UTF-8";
    if (!target.open("w")) {
        throw new Error("Cannot open " + target.fsName + " for writing.");
    }
    target.write(text);
    target.close();
    try { tmp.remove(); } catch (e) {}
}

function itemTypeName(item) {
    if (item instanceof CompItem) { return "composition"; }
    if (item instanceof FolderItem) { return "folder"; }
    if (item instanceof FootageItem) {
        if (item.mainSource instanceof SolidSource) { return "solid"; }
        if (item.mainSource instanceof PlaceholderSource) { return "placeholder"; }
        return "footage";
    }
    return "unknown";
}

function layerTypeName(layer) {
    if (layer instanceof TextLayer) { return "text"; }
    if (layer instanceof ShapeLayer) { return "shape"; }
    if (layer instanceof CameraLayer) { return "camera"; }
    if (layer instanceof LightLayer) { return "light"; }
    if (layer.adjustmentLayer) { return "adjustment"; }
    if (layer.nullLayer) { return "null"; }
    if (layer.source instanceof CompItem) { return "precomp"; }
    if (layer.source && layer.source.mainSource instanceof SolidSource) { return "solid"; }
    return "footage";
}

function ping() {
    return JSON.stringify({
        status: "success",
        bridgeVersion: BRIDGE_VERSION,
        aeVersion: app.version,
        projectName: app.project.file ? app.project.file.name : "Untitled Project",
        allowRawScripts: rawScriptsAllowed()
    });
}

function getProjectInfo(args) {
    var params = args || {};
    var maxItems = hasValue(params.maxItems) ? Number(params.maxItems) : 200;
    var project = app.project;
    var result = {
        status: "success",
        projectName: project.file ? project.file.name : "Untitled Project",
        path: project.file ? project.file.fsName : "",
        dirty: project.dirty,
        numItems: project.numItems,
        bitsPerChannel: project.bitsPerChannel,
        items: [],
        itemCounts: { compositions: 0, footage: 0, folders: 0, solids: 0, other: 0 }
    };

    for (var i = 1; i <= project.numItems; i++) {
        var item = project.item(i);
        var type = itemTypeName(item);
        if (type === "composition") { result.itemCounts.compositions++; }
        else if (type === "footage") { result.itemCounts.footage++; }
        else if (type === "folder") { result.itemCounts.folders++; }
        else if (type === "solid") { result.itemCounts.solids++; }
        else { result.itemCounts.other++; }

        if (result.items.length < maxItems) {
            result.items.push({
                index: i,
                id: item.id,
                name: item.name,
                type: type,
                folder: (item.parentFolder && item.parentFolder !== project.rootFolder) ? item.parentFolder.name : null
            });
        }
    }
    result.truncated = project.numItems > result.items.length;

    if (project.activeItem instanceof CompItem) {
        var ac = project.activeItem;
        result.activeComp = {
            id: ac.id,
            name: ac.name,
            width: ac.width,
            height: ac.height,
            duration: ac.duration,
            frameRate: ac.frameRate,
            numLayers: ac.numLayers,
            time: ac.time
        };
    }

    return JSON.stringify(result);
}

function listCompositions() {
    var project = app.project;
    var result = { status: "success", compositions: [] };
    for (var i = 1; i <= project.numItems; i++) {
        var item = project.item(i);
        if (item instanceof CompItem) {
            result.compositions.push({
                index: i,
                id: item.id,
                name: item.name,
                duration: item.duration,
                frameRate: item.frameRate,
                width: item.width,
                height: item.height,
                numLayers: item.numLayers,
                isActive: project.activeItem === item
            });
        }
    }
    return JSON.stringify(result);
}

function getLayerInfo(args) {
    var comp = resolveComp(args);
    var result = { status: "success", composition: compSummary(comp), layers: [] };
    for (var i = 1; i <= comp.numLayers; i++) {
        var layer = comp.layer(i);
        var info = {
            index: layer.index,
            name: layer.name,
            type: layerTypeName(layer),
            enabled: layer.enabled,
            locked: layer.locked,
            solo: layer.solo,
            shy: layer.shy,
            inPoint: layer.inPoint,
            outPoint: layer.outPoint,
            startTime: layer.startTime,
            parent: layer.parent ? layerSummary(layer.parent) : null,
            label: layer.label
        };
        try { info.id = layer.id; } catch (e1) {}
        try { info.threeD = !!layer.threeDLayer; } catch (e2) {}
        try { info.hasVideo = layer.hasVideo; info.hasAudio = layer.hasAudio; } catch (e3) {}
        try { info.sourceName = layer.source ? layer.source.name : null; } catch (e4) {}
        try {
            var fx = layer.property("ADBE Effect Parade");
            info.effectCount = fx ? fx.numProperties : 0;
        } catch (e5) {}
        result.layers.push(info);
    }
    return JSON.stringify(result);
}

function renderFramePreview(args) {
    var comp = resolveComp(args);
    if (!hasValue(args.outputPath)) {
        throw new Error("outputPath is required.");
    }
    var time = hasValue(args.timeInSeconds) ? Number(args.timeInSeconds) : comp.time;
    // By default keep previews around 1920 px wide so they stay small enough to return.
    var factor = hasValue(args.downsample)
        ? Math.max(1, Math.min(8, Math.round(Number(args.downsample))))
        : Math.max(1, Math.min(8, Math.ceil(comp.width / 1920)));
    var outFile = new File(args.outputPath);
    if (outFile.exists) {
        outFile.remove();
    }

    var previousFactor = comp.resolutionFactor;
    try {
        if (factor > 1) {
            comp.resolutionFactor = [factor, factor];
        }
        comp.saveFrameToPng(time, outFile);
    } finally {
        comp.resolutionFactor = previousFactor;
    }

    return JSON.stringify({
        status: "success",
        composition: compSummary(comp),
        timeInSeconds: time,
        width: Math.round(comp.width / factor),
        height: Math.round(comp.height / factor),
        outputPath: outFile.fsName
    });
}


function duplicateLayer(args) {
    var resolved = resolveCompAndLayer(args);
    var copy = resolved.layer.duplicate();
    if (hasValue(args.newName)) {
        copy.name = args.newName;
    }
    return JSON.stringify({
        status: "success",
        composition: compSummary(resolved.comp),
        original: layerSummary(resolved.layer),
        duplicate: layerSummary(copy)
    });
}

function deleteLayer(args) {
    var resolved = resolveCompAndLayer(args);
    var removed = layerSummary(resolved.layer);
    resolved.layer.remove();
    return JSON.stringify({
        status: "success",
        composition: compSummary(resolved.comp),
        removed: removed
    });
}

function resolveTargetLayer(comp, args) {
    return resolveLayer(comp, {
        layerId: args.targetLayerId,
        layerName: args.targetLayerName,
        layerIndex: args.targetLayerIndex
    }, false);
}

function moveLayer(args) {
    var resolved = resolveCompAndLayer(args);
    var layer = resolved.layer;
    var where = args.position || "top";
    var oldIndex = layer.index;

    if (where === "top") {
        layer.moveToBeginning();
    } else if (where === "bottom") {
        layer.moveToEnd();
    } else if (where === "before" || where === "after") {
        var target = resolveTargetLayer(resolved.comp, args);
        if (!target) {
            throw new Error("position '" + where + "' needs targetLayerId, targetLayerName or targetLayerIndex.");
        }
        if (where === "before") { layer.moveBefore(target); } else { layer.moveAfter(target); }
    } else {
        throw new Error("position must be top, bottom, before or after.");
    }

    return JSON.stringify({
        status: "success",
        composition: compSummary(resolved.comp),
        layer: layerSummary(layer),
        previousIndex: oldIndex
    });
}

function setLayerParent(args) {
    var resolved = resolveCompAndLayer(args);
    var parent = resolveTargetLayer(resolved.comp, {
        targetLayerId: args.parentLayerId,
        targetLayerName: args.parentLayerName,
        targetLayerIndex: args.parentLayerIndex
    });
    if (parent === resolved.layer) {
        throw new Error("A layer cannot be its own parent.");
    }
    resolved.layer.parent = parent;
    return JSON.stringify({
        status: "success",
        composition: compSummary(resolved.comp),
        layer: layerSummary(resolved.layer),
        parent: parent ? layerSummary(parent) : null
    });
}

function precomposeLayers(args) {
    var comp = resolveComp(args);
    var indices = [];
    var i;

    if (args.layerIndices instanceof Array) {
        for (i = 0; i < args.layerIndices.length; i++) {
            indices.push(resolveLayer(comp, { layerIndex: args.layerIndices[i] }, true).index);
        }
    }
    if (args.layerNames instanceof Array) {
        for (i = 0; i < args.layerNames.length; i++) {
            indices.push(resolveLayer(comp, { layerName: args.layerNames[i] }, true).index);
        }
    }
    if (args.layerIds instanceof Array) {
        for (i = 0; i < args.layerIds.length; i++) {
            indices.push(resolveLayer(comp, { layerId: args.layerIds[i] }, true).index);
        }
    }
    if (indices.length === 0) {
        throw new Error("Provide layerIndices, layerNames or layerIds.");
    }

    var name = hasValue(args.name) ? args.name : comp.name + " Precomp";
    var moveAll = args.moveAllAttributes !== false;
    if (!moveAll && indices.length > 1) {
        throw new Error("moveAllAttributes can only be false when precomposing a single layer.");
    }
    var newComp = comp.layers.precompose(indices, name, moveAll);

    return JSON.stringify({
        status: "success",
        composition: compSummary(comp),
        precomp: compSummary(newComp),
        layerCount: indices.length
    });
}


function addToRenderQueue(args) {
    var comp = resolveComp(args);
    var rqItem = app.project.renderQueue.items.add(comp);
    var om = rqItem.outputModule(1);

    if (hasValue(args.renderSettingsTemplate)) {
        rqItem.applyTemplate(args.renderSettingsTemplate);
    }
    if (hasValue(args.outputModuleTemplate)) {
        om.applyTemplate(args.outputModuleTemplate);
    }
    if (hasValue(args.outputPath)) {
        om.file = new File(args.outputPath);
    }

    var result = {
        status: "success",
        composition: compSummary(comp),
        renderQueueIndex: app.project.renderQueue.numItems,
        outputPath: om.file ? om.file.fsName : null,
        renderSettingsTemplates: rqItem.templates,
        outputModuleTemplates: om.templates
    };

    if (args.render) {
        app.project.renderQueue.render();
        result.rendered = true;
        result.renderStatus = String(rqItem.status);
    }

    return JSON.stringify(result);
}

function executeScript(args) {
    if (!rawScriptsAllowed()) {
        throw new Error("Raw ExtendScript is disabled. Tick 'Allow raw ExtendScript' in the MCP Bridge panel to allow it.");
    }
    if (!hasValue(args.code)) {
        throw new Error("code is required.");
    }
    var fn = new Function(args.code);
    var value = fn();
    var serializable = value;
    try {
        JSON.stringify(value);
    } catch (e) {
        serializable = String(value);
    }
    return JSON.stringify({ status: "success", result: (serializable === undefined ? null : serializable) });
}

// ---------------------------------------------------------------------------
// Generic property access: paths, values, keyframes, expressions
// ---------------------------------------------------------------------------

var VALUE_TYPE_NAMES = ["NO_VALUE", "ThreeD_SPATIAL", "ThreeD", "TwoD_SPATIAL", "TwoD", "OneD", "COLOR",
    "CUSTOM_VALUE", "MARKER", "LAYER_INDEX", "MASK_INDEX", "SHAPE", "TEXT_DOCUMENT"];
var INTERPOLATION_NAMES = ["LINEAR", "BEZIER", "HOLD"];
var JUSTIFICATION_NAMES = ["LEFT_JUSTIFY", "CENTER_JUSTIFY", "RIGHT_JUSTIFY", "FULL_JUSTIFY_LASTLINE_LEFT",
    "FULL_JUSTIFY_LASTLINE_RIGHT", "FULL_JUSTIFY_LASTLINE_CENTER", "FULL_JUSTIFY_LASTLINE_FULL", "MULTIPLE_JUSTIFICATIONS"];
var JUSTIFICATION_ALIASES = { left: "LEFT_JUSTIFY", center: "CENTER_JUSTIFY", centre: "CENTER_JUSTIFY", right: "RIGHT_JUSTIFY", full: "FULL_JUSTIFY_LASTLINE_FULL" };

function enumName(enumObject, names, value) {
    for (var i = 0; i < names.length; i++) {
        try {
            if (enumObject[names[i]] === value) {
                return names[i];
            }
        } catch (e) {}
    }
    return null;
}

function isGroupProperty(prop) {
    try {
        return prop.propertyType === PropertyType.NAMED_GROUP || prop.propertyType === PropertyType.INDEXED_GROUP;
    } catch (e) {
        return false;
    }
}

function isIndexedGroup(prop) {
    try {
        return prop.propertyType === PropertyType.INDEXED_GROUP;
    } catch (e) {
        return false;
    }
}

// Path tokens from the layer down to prop: matchNames, or 1-based indexes inside indexed groups
// (effects, masks, shape contents, text animators) where matchNames repeat.
function propertyPathOf(prop) {
    var tokens = [];
    var current = prop;
    var guard = 0;
    while (current && current.propertyDepth > 0 && guard < 64) {
        var parent = current.parentProperty;
        var parentIsIndexed = parent && parent.propertyDepth > 0 && isIndexedGroup(parent);
        tokens.unshift(parentIsIndexed ? current.propertyIndex : current.matchName);
        current = parent;
        guard++;
    }
    return tokens;
}

function layerOfProperty(prop) {
    try {
        return prop.propertyGroup(prop.propertyDepth);
    } catch (e) {
        return null;
    }
}

function normalizePathTokens(pathInput) {
    var tokens = normalizePropertyPath(pathInput);
    var result = [];
    for (var i = 0; i < tokens.length; i++) {
        var token = tokens[i];
        if (typeof token === "string" && /^\d+$/.test(token)) {
            token = parseInt(token, 10);
        }
        if (token !== "" && token !== null && token !== undefined) {
            result.push(token);
        }
    }
    return result;
}

function describeChildren(group) {
    var names = [];
    try {
        for (var i = 1; i <= group.numProperties && i <= 60; i++) {
            var child = group.property(i);
            names.push(i + ": " + child.name + " (" + child.matchName + ")");
        }
    } catch (e) {}
    return names.join(", ");
}

// Follow path tokens (names, matchNames or 1-based indexes) from a layer or property group.
function resolvePropertyFromPath(root, pathInput) {
    var tokens = normalizePathTokens(pathInput);
    var current = root;
    for (var i = 0; i < tokens.length; i++) {
        var token = tokens[i];
        var next = null;
        try {
            next = current.property(token);
        } catch (e) {
            next = null;
        }
        if (!next && typeof token === "string") {
            next = findPropertyByNameOrMatchName(current, token);
        }
        if (!next) {
            throw new Error("Property path not found at '" + token + "' (step " + (i + 1) + " of " + tokens.length + "). " +
                "Children of '" + current.name + "': " + describeChildren(current));
        }
        current = next;
    }
    return current;
}

function resolveTargetProperty(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, true);
    var path = normalizePathTokens(args.path);
    if (path.length === 0) {
        throw new Error("path is required, e.g. ['ADBE Transform Group', 'ADBE Position'] or 'Transform/Position'.");
    }
    var prop = resolvePropertyFromPath(layer, path);
    return { comp: comp, layer: layer, property: prop };
}

function serializeTextDocument(doc) {
    var result = {};
    var fields = ["text", "font", "fontFamily", "fontStyle", "fontSize", "fillColor", "strokeColor", "strokeWidth",
        "applyFill", "applyStroke", "strokeOverFill", "tracking", "leading", "autoLeading", "baselineShift",
        "horizontalScale", "verticalScale", "allCaps", "smallCaps", "fauxBold", "fauxItalic", "boxText", "pointText", "boxTextSize"];
    for (var i = 0; i < fields.length; i++) {
        try {
            var v = doc[fields[i]];
            if (v !== undefined && typeof v !== "function") {
                result[fields[i]] = v;
            }
        } catch (e) {}
    }
    try {
        result.justification = enumName(ParagraphJustification, JUSTIFICATION_NAMES, doc.justification);
    } catch (e) {}
    return result;
}

function serializeAeValue(value, valueType) {
    if (value === undefined || value === null) {
        return null;
    }
    try {
        if (valueType === PropertyValueType.SHAPE) {
            return { vertices: value.vertices, inTangents: value.inTangents, outTangents: value.outTangents, closed: value.closed };
        }
        if (valueType === PropertyValueType.TEXT_DOCUMENT) {
            return serializeTextDocument(value);
        }
        if (valueType === PropertyValueType.MARKER) {
            return { comment: value.comment, duration: value.duration, chapter: value.chapter, url: value.url, label: value.label };
        }
    } catch (e) {}
    if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
        return value;
    }
    if (value instanceof Array) {
        return value;
    }
    try {
        JSON.stringify(value);
        return value;
    } catch (e2) {
        return String(value);
    }
}

function expressionStatus(prop, comp) {
    var status = { expression: "", enabled: false, error: "" };
    try {
        if (!prop.canSetExpression) {
            return null;
        }
        status.expression = prop.expression;
        if (status.expression !== "") {
            // Evaluate once so expressionError is current.
            try {
                prop.valueAtTime(comp ? comp.time : 0, false);
            } catch (evalError) {}
        }
        status.enabled = prop.expressionEnabled;
        status.error = prop.expressionError || "";
    } catch (e) {}
    return status;
}

function describeProperty(prop, options, depth, counter, comp) {
    counter.count++;
    var info = { name: prop.name, matchName: prop.matchName, index: prop.propertyIndex, path: propertyPathOf(prop) };
    var group = isGroupProperty(prop);
    try {
        if (prop.canSetEnabled) {
            info.enabled = prop.enabled;
        }
    } catch (e) {}

    if (group) {
        info.type = isIndexedGroup(prop) ? "indexedGroup" : "group";
        info.numProperties = prop.numProperties;
        if (depth < options.maxDepth) {
            info.children = [];
            for (var i = 1; i <= prop.numProperties; i++) {
                if (counter.count >= options.maxProperties) {
                    counter.truncated = true;
                    break;
                }
                var child = null;
                try {
                    child = prop.property(i);
                } catch (e2) {}
                if (!child) {
                    continue;
                }
                var described = describeProperty(child, options, depth + 1, counter, comp);
                if (described) {
                    info.children.push(described);
                }
            }
            if (options.modifiedOnly && info.children.length === 0 && depth > 0) {
                return null;
            }
        }
        return info;
    }

    info.type = "property";
    var valueType = null;
    try {
        valueType = prop.propertyValueType;
        info.valueType = enumName(PropertyValueType, VALUE_TYPE_NAMES, valueType);
    } catch (e3) {}
    try {
        info.numKeys = prop.numKeys;
    } catch (e4) {}
    var expr = expressionStatus(prop, comp);
    if (expr && expr.expression !== "") {
        info.expression = expr.expression;
        info.expressionEnabled = expr.enabled;
        if (expr.error) {
            info.expressionError = expr.error;
        }
    }
    if (options.modifiedOnly) {
        var modified = false;
        try {
            modified = prop.isModified;
        } catch (e5) {}
        if (!modified && !info.numKeys && !info.expression) {
            counter.count--;
            return null;
        }
    }
    if (options.includeValues && valueType !== PropertyValueType.NO_VALUE && valueType !== PropertyValueType.CUSTOM_VALUE) {
        try {
            info.value = serializeAeValue(prop.value, valueType);
        } catch (e6) {}
    }
    try {
        if (prop.hasMin) { info.min = prop.minValue; }
        if (prop.hasMax) { info.max = prop.maxValue; }
    } catch (e7) {}
    try {
        if (prop.unitsText) { info.units = prop.unitsText; }
    } catch (e8) {}
    info.canKeyframe = !!prop.canVaryOverTime;
    info.canSetExpression = !!prop.canSetExpression;
    return info;
}

function getProperties(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, true);
    var path = normalizePathTokens(args.path);
    var root = path.length > 0 ? resolvePropertyFromPath(layer, path) : layer;
    var options = {
        maxDepth: hasValue(args.maxDepth) ? Number(args.maxDepth) : (path.length > 0 ? 4 : 2),
        includeValues: args.includeValues !== false,
        modifiedOnly: !!args.modifiedOnly,
        maxProperties: hasValue(args.maxProperties) ? Number(args.maxProperties) : 400
    };
    var counter = { count: 0, truncated: false };
    var tree;
    if (path.length > 0) {
        tree = describeProperty(root, options, 0, counter, comp);
    } else {
        tree = { name: layer.name, matchName: layer.matchName, type: "layer", path: [], children: [] };
        for (var i = 1; i <= layer.numProperties; i++) {
            if (counter.count >= options.maxProperties) {
                counter.truncated = true;
                break;
            }
            var child = null;
            try {
                child = layer.property(i);
            } catch (e) {}
            if (child) {
                var described = describeProperty(child, options, 1, counter, comp);
                if (described) {
                    tree.children.push(described);
                }
            }
        }
    }
    return {
        status: "success",
        composition: compSummary(comp),
        layer: layerSummary(layer),
        propertyCount: counter.count,
        truncated: counter.truncated,
        note: counter.truncated ? "Output was cut at maxProperties; pass a deeper path or raise maxProperties." : undefined,
        tree: tree
    };
}

function applyTextDocumentFields(doc, fields, warnings) {
    for (var key in fields) {
        if (!fields.hasOwnProperty(key)) {
            continue;
        }
        var v = fields[key];
        try {
            if (key === "justification") {
                var enumKey = JUSTIFICATION_ALIASES[String(v).toLowerCase()] || String(v).toUpperCase();
                if (ParagraphJustification[enumKey] === undefined) {
                    throw new Error("unknown justification " + v);
                }
                doc.justification = ParagraphJustification[enumKey];
            } else if (key === "fillColor" || key === "strokeColor") {
                doc[key] = (v instanceof Array && v.length > 3) ? [v[0], v[1], v[2]] : v;
                if (key === "fillColor" && fields.applyFill === undefined) { doc.applyFill = true; }
                if (key === "strokeColor" && fields.applyStroke === undefined) { doc.applyStroke = true; }
            } else {
                doc[key] = v;
            }
        } catch (e) {
            warnings.push("Text field '" + key + "' was not applied: " + e.toString());
        }
    }
    return doc;
}

// Convert a JSON value into what the property expects (Shape, TextDocument, MarkerValue, 4-channel color...).
function toAeValue(prop, rawValue, warnings) {
    var value = coerceScriptValue(rawValue);
    var valueType = prop.propertyValueType;
    if (valueType === PropertyValueType.SHAPE) {
        if (!value || !(value.vertices instanceof Array)) {
            throw new Error("A path value needs { vertices: [[x,y],...], inTangents?, outTangents?, closed? }.");
        }
        var shape = new Shape();
        var zeros = [];
        for (var i = 0; i < value.vertices.length; i++) {
            zeros.push([0, 0]);
        }
        shape.vertices = value.vertices;
        shape.inTangents = value.inTangents || zeros;
        shape.outTangents = value.outTangents || zeros;
        shape.closed = value.closed !== false;
        return shape;
    }
    if (valueType === PropertyValueType.TEXT_DOCUMENT) {
        var doc = prop.value;
        if (typeof value === "string") {
            doc.text = value;
            return doc;
        }
        return applyTextDocumentFields(doc, value || {}, warnings);
    }
    if (valueType === PropertyValueType.MARKER) {
        var spec = (typeof value === "string") ? { comment: value } : (value || {});
        var marker = new MarkerValue(spec.comment || "");
        if (hasValue(spec.duration)) { marker.duration = Number(spec.duration); }
        if (hasValue(spec.chapter)) { marker.chapter = spec.chapter; }
        if (hasValue(spec.url)) { marker.url = spec.url; }
        if (hasValue(spec.label)) { marker.label = Number(spec.label); }
        return marker;
    }
    if (valueType === PropertyValueType.COLOR && value instanceof Array && value.length === 3) {
        return [value[0], value[1], value[2], 1];
    }
    return value;
}

function hasKeys(obj) {
    if (!obj) {
        return false;
    }
    for (var k in obj) {
        if (obj.hasOwnProperty(k)) {
            return true;
        }
    }
    return false;
}

function setKeyAtTime(prop, time, rawValue, options, warnings) {
    prop.setValueAtTime(Number(time), toAeValue(prop, rawValue, warnings));
    var keyIndex = findKeyIndexAtTime(prop, Number(time));
    if (keyIndex > 0 && hasKeys(options)) {
        applyKeyframeGraphOptions(prop, keyIndex, options);
    }
    return keyIndex;
}

function setProperty(args) {
    var target = resolveTargetProperty(args);
    var prop = target.property;
    var warnings = [];
    var changes = [];

    if (hasValue(args.newName)) {
        prop.name = String(args.newName);
        changes.push("renamed");
    }
    if (args.enabled !== undefined && args.enabled !== null) {
        if (!prop.canSetEnabled) {
            throw new Error("'" + prop.name + "' cannot be switched on or off.");
        }
        prop.enabled = !!args.enabled;
        changes.push(args.enabled ? "enabled" : "disabled");
    }

    if (!isGroupProperty(prop)) {
        if (args.removeAllKeyframes) {
            for (var r = prop.numKeys; r >= 1; r--) {
                prop.removeKey(r);
            }
            changes.push("keyframes removed");
        }
        var graphOptions = args.keyframeOptions || {};
        if (args.value !== undefined) {
            if (hasValue(args.timeInSeconds)) {
                if (!prop.canVaryOverTime) {
                    throw new Error("'" + prop.name + "' cannot be keyframed.");
                }
                setKeyAtTime(prop, args.timeInSeconds, args.value, graphOptions, warnings);
                changes.push("keyframe at " + args.timeInSeconds + "s");
            } else if (prop.numKeys > 0) {
                // Matches the UI: changing a keyframed property sets a key at the current time.
                setKeyAtTime(prop, target.comp.time, args.value, graphOptions, warnings);
                changes.push("keyframe at current time " + target.comp.time + "s (property is animated)");
            } else {
                prop.setValue(toAeValue(prop, args.value, warnings));
                changes.push("value");
            }
        }
        if (args.keyframes instanceof Array) {
            if (!prop.canVaryOverTime) {
                throw new Error("'" + prop.name + "' cannot be keyframed.");
            }
            for (var k = 0; k < args.keyframes.length; k++) {
                var kf = args.keyframes[k];
                if (!kf || !hasValue(kf.time)) {
                    throw new Error("keyframes[" + k + "] needs time and value.");
                }
                var merged = {};
                var key;
                for (key in graphOptions) { if (graphOptions.hasOwnProperty(key)) { merged[key] = graphOptions[key]; } }
                for (key in kf) {
                    if (kf.hasOwnProperty(key) && key !== "time" && key !== "value") { merged[key] = kf[key]; }
                }
                setKeyAtTime(prop, kf.time, kf.value, merged, warnings);
            }
            changes.push(args.keyframes.length + " keyframes");
        }
    } else if (args.value !== undefined || args.keyframes || args.expression !== undefined) {
        throw new Error("'" + prop.name + "' is a group; give the path to a property inside it. Children: " + describeChildren(prop));
    }

    var expr = null;
    if (args.expression !== undefined && args.expression !== null) {
        if (!prop.canSetExpression) {
            throw new Error("'" + prop.name + "' does not support expressions.");
        }
        prop.expression = String(args.expression);
        changes.push(args.expression === "" ? "expression removed" : "expression");
    }
    if (args.expressionEnabled !== undefined && args.expressionEnabled !== null && prop.canSetExpression) {
        prop.expressionEnabled = !!args.expressionEnabled;
    }
    if (!isGroupProperty(prop)) {
        expr = expressionStatus(prop, target.comp);
    }

    var result = {
        status: "success",
        changes: changes,
        composition: compSummary(target.comp),
        layer: layerSummary(target.layer),
        property: { name: prop.name, matchName: prop.matchName, path: propertyPathOf(prop) }
    };
    if (!isGroupProperty(prop)) {
        try { result.property.value = serializeAeValue(prop.value, prop.propertyValueType); } catch (e) {}
        try { result.property.numKeys = prop.numKeys; } catch (e2) {}
    }
    if (expr && expr.expression !== "") {
        result.property.expression = expr.expression;
        result.property.expressionEnabled = expr.enabled;
        if (expr.error) {
            result.status = "error";
            result.expressionError = expr.error;
            result.message = "The expression was applied but After Effects reports an error: " + expr.error +
                ". It is still on the property; fix it with another set-property call or remove it with expression \"\".";
        }
    }
    if (warnings.length > 0) {
        result.warnings = warnings;
    }
    return result;
}

function addProperty(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, true);
    var parentPath = normalizePathTokens(args.parentPath);
    var parent = parentPath.length > 0 ? resolvePropertyFromPath(layer, parentPath) : layer;
    if (!hasValue(args.matchName)) {
        throw new Error("matchName is required, e.g. 'ADBE Mask Atom', 'ADBE Vector Group', 'ADBE Text Animator'.");
    }
    if (!parent.canAddProperty || !parent.canAddProperty(args.matchName)) {
        throw new Error("'" + args.matchName + "' cannot be added to '" + parent.name + "' (" + parent.matchName + ").");
    }
    var added = parent.addProperty(args.matchName);
    if (hasValue(args.name)) {
        try {
            added.name = String(args.name);
        } catch (e) {}
    }
    return {
        status: "success",
        composition: compSummary(comp),
        layer: layerSummary(layer),
        added: { name: added.name, matchName: added.matchName, index: added.propertyIndex, path: propertyPathOf(added) },
        children: isGroupProperty(added) ? describeChildren(added) : undefined
    };
}

function removeProperty(args) {
    var target = resolveTargetProperty(args);
    var prop = target.property;
    var info = { name: prop.name, matchName: prop.matchName, path: propertyPathOf(prop) };
    try {
        prop.remove();
    } catch (e) {
        throw new Error("'" + prop.name + "' cannot be removed (only effects, masks, shape items, text animators and similar can): " + e.toString());
    }
    return { status: "success", removed: info, layer: layerSummary(target.layer) };
}

function easeToJson(easeArray) {
    var result = [];
    for (var i = 0; i < easeArray.length; i++) {
        result.push({ speed: easeArray[i].speed, influence: easeArray[i].influence });
    }
    return result;
}

function describeKeyframe(prop, i) {
    var key = { index: i, time: prop.keyTime(i) };
    try { key.value = serializeAeValue(prop.keyValue(i), prop.propertyValueType); } catch (e) {}
    try {
        key.interpolationIn = String(enumName(KeyframeInterpolationType, INTERPOLATION_NAMES, prop.keyInInterpolationType(i))).toLowerCase();
        key.interpolationOut = String(enumName(KeyframeInterpolationType, INTERPOLATION_NAMES, prop.keyOutInterpolationType(i))).toLowerCase();
    } catch (e2) {}
    try {
        key.easeIn = easeToJson(prop.keyInTemporalEase(i));
        key.easeOut = easeToJson(prop.keyOutTemporalEase(i));
        key.temporalContinuous = prop.keyTemporalContinuous(i);
        key.temporalAutoBezier = prop.keyTemporalAutoBezier(i);
    } catch (e3) {}
    try {
        if (prop.isSpatial) {
            key.spatialTangentsIn = prop.keyInSpatialTangent(i);
            key.spatialTangentsOut = prop.keyOutSpatialTangent(i);
            key.spatialContinuous = prop.keySpatialContinuous(i);
            key.spatialAutoBezier = prop.keySpatialAutoBezier(i);
            key.roving = prop.keyRoving(i);
        }
    } catch (e4) {}
    try { key.selected = prop.keySelected(i); } catch (e5) {}
    return key;
}

function getKeyframes(args) {
    var target = resolveTargetProperty(args);
    var prop = target.property;
    if (isGroupProperty(prop)) {
        throw new Error("'" + prop.name + "' is a group; give the path to a property inside it.");
    }
    var keys = [];
    var limit = hasValue(args.maxKeys) ? Number(args.maxKeys) : 500;
    for (var i = 1; i <= prop.numKeys && keys.length < limit; i++) {
        var t = prop.keyTime(i);
        if (hasValue(args.fromTime) && t < Number(args.fromTime) - 0.0001) { continue; }
        if (hasValue(args.toTime) && t > Number(args.toTime) + 0.0001) { continue; }
        keys.push(describeKeyframe(prop, i));
    }
    var expr = expressionStatus(prop, target.comp);
    return {
        status: "success",
        composition: compSummary(target.comp),
        layer: layerSummary(target.layer),
        property: {
            name: prop.name,
            matchName: prop.matchName,
            path: propertyPathOf(prop),
            valueType: enumName(PropertyValueType, VALUE_TYPE_NAMES, prop.propertyValueType),
            isSpatial: !!prop.isSpatial,
            numKeys: prop.numKeys,
            expression: expr && expr.expression !== "" ? expr.expression : undefined,
            expressionError: expr && expr.error ? expr.error : undefined
        },
        keyframes: keys
    };
}

function selectKeyIndices(prop, args) {
    var indices = [];
    var i;
    if (args.keyIndices instanceof Array && args.keyIndices.length > 0) {
        for (i = 0; i < args.keyIndices.length; i++) {
            var n = Number(args.keyIndices[i]);
            if (n < 1 || n > prop.numKeys) {
                throw new Error("Keyframe index " + n + " is out of range (property has " + prop.numKeys + " keyframes).");
            }
            indices.push(n);
        }
    } else if (hasValue(args.fromTime) || hasValue(args.toTime) || args.all || args.selectedOnly) {
        for (i = 1; i <= prop.numKeys; i++) {
            var t = prop.keyTime(i);
            if (hasValue(args.fromTime) && t < Number(args.fromTime) - 0.0001) { continue; }
            if (hasValue(args.toTime) && t > Number(args.toTime) + 0.0001) { continue; }
            if (args.selectedOnly && !prop.keySelected(i)) { continue; }
            indices.push(i);
        }
    } else {
        throw new Error("Choose keyframes with keyIndices, fromTime/toTime, selectedOnly or all: true.");
    }
    indices.sort(function (a, b) { return a - b; });
    return indices;
}

function captureKey(prop, i) {
    var key = { time: prop.keyTime(i), value: prop.keyValue(i) };
    key.inType = prop.keyInInterpolationType(i);
    key.outType = prop.keyOutInterpolationType(i);
    try {
        key.easeIn = prop.keyInTemporalEase(i);
        key.easeOut = prop.keyOutTemporalEase(i);
        key.temporalContinuous = prop.keyTemporalContinuous(i);
        key.temporalAutoBezier = prop.keyTemporalAutoBezier(i);
    } catch (e) {}
    if (prop.isSpatial) {
        try {
            key.spatialIn = prop.keyInSpatialTangent(i);
            key.spatialOut = prop.keyOutSpatialTangent(i);
            key.spatialContinuous = prop.keySpatialContinuous(i);
            key.spatialAutoBezier = prop.keySpatialAutoBezier(i);
            key.roving = prop.keyRoving(i);
        } catch (e2) {}
    }
    return key;
}

function restoreKey(prop, key, time) {
    var index = prop.addKey(time);
    prop.setValueAtKey(index, key.value);
    try { prop.setInterpolationTypeAtKey(index, key.inType, key.outType); } catch (e) {}
    try {
        if (key.easeIn) {
            prop.setTemporalEaseAtKey(index, key.easeIn, key.easeOut);
            prop.setTemporalContinuousAtKey(index, key.temporalContinuous);
            prop.setTemporalAutoBezierAtKey(index, key.temporalAutoBezier);
        }
    } catch (e2) {}
    if (key.spatialIn) {
        try {
            prop.setSpatialTangentsAtKey(index, key.spatialIn, key.spatialOut);
            prop.setSpatialContinuousAtKey(index, key.spatialContinuous);
            prop.setSpatialAutoBezierAtKey(index, key.spatialAutoBezier);
            prop.setRovingAtKey(index, key.roving);
        } catch (e3) {}
    }
    return index;
}

function editKeyframes(args) {
    var target = resolveTargetProperty(args);
    var prop = target.property;
    if (isGroupProperty(prop) || !prop.canVaryOverTime) {
        throw new Error("'" + prop.name + "' has no keyframes to edit.");
    }
    var indices = selectKeyIndices(prop, args);
    var warnings = [];
    var action;
    var i;

    if (args.remove) {
        for (i = indices.length - 1; i >= 0; i--) {
            prop.removeKey(indices[i]);
        }
        action = "removed " + indices.length + " keyframes";
    } else if (hasValue(args.shiftSeconds) || hasValue(args.scaleTime)) {
        // After Effects cannot move a keyframe, so copy each one, delete it and re-create it at the new time.
        var shift = hasValue(args.shiftSeconds) ? Number(args.shiftSeconds) : 0;
        var scale = hasValue(args.scaleTime) ? Number(args.scaleTime) : 1;
        var anchor = hasValue(args.scaleAnchorTime) ? Number(args.scaleAnchorTime) : (indices.length ? prop.keyTime(indices[0]) : 0);
        var captured = [];
        for (i = 0; i < indices.length; i++) {
            captured.push(captureKey(prop, indices[i]));
        }
        for (i = indices.length - 1; i >= 0; i--) {
            prop.removeKey(indices[i]);
        }
        for (i = 0; i < captured.length; i++) {
            var newTime = anchor + (captured[i].time - anchor) * scale + shift;
            restoreKey(prop, captured[i], newTime);
        }
        action = "retimed " + captured.length + " keyframes";
    } else {
        var options = args.keyframeOptions || {};
        for (i = 0; i < indices.length; i++) {
            if (args.value !== undefined) {
                prop.setValueAtKey(indices[i], toAeValue(prop, args.value, warnings));
            }
            if (hasKeys(options)) {
                applyKeyframeGraphOptions(prop, indices[i], options);
            }
        }
        action = "updated " + indices.length + " keyframes";
    }

    var keys = [];
    for (i = 1; i <= prop.numKeys && i <= 200; i++) {
        keys.push(describeKeyframe(prop, i));
    }
    return {
        status: "success",
        action: action,
        layer: layerSummary(target.layer),
        property: { name: prop.name, matchName: prop.matchName, path: propertyPathOf(prop), numKeys: prop.numKeys },
        keyframes: keys,
        warnings: warnings.length ? warnings : undefined
    };
}

// ---------------------------------------------------------------------------
// Selection, menu commands, expression checks, batches
// ---------------------------------------------------------------------------

function getSelection(args) {
    var result = { status: "success", activeComposition: null, selectedLayers: [], selectedProperties: [], projectSelection: [] };
    try {
        var sel = app.project.selection;
        for (var p = 0; p < sel.length; p++) {
            result.projectSelection.push({ id: sel[p].id, name: sel[p].name, type: itemTypeName(sel[p]) });
        }
    } catch (e) {}

    var comp = app.project.activeItem;
    if (!(comp instanceof CompItem)) {
        result.message = "No composition is active.";
        return result;
    }
    result.activeComposition = compSummary(comp);
    result.currentTime = comp.time;
    result.workAreaStart = comp.workAreaStart;
    result.workAreaDuration = comp.workAreaDuration;

    var layers = comp.selectedLayers;
    for (var i = 0; i < layers.length; i++) {
        result.selectedLayers.push(layerSummary(layers[i]));
    }
    var props = comp.selectedProperties;
    for (var j = 0; j < props.length && j < 200; j++) {
        var prop = props[j];
        var entry = { name: prop.name, matchName: prop.matchName, path: propertyPathOf(prop), isGroup: isGroupProperty(prop) };
        var layer = layerOfProperty(prop);
        if (layer) {
            entry.layer = layerSummary(layer);
        }
        if (!entry.isGroup) {
            try {
                var keys = prop.selectedKeys;
                if (keys && keys.length) {
                    entry.selectedKeys = [];
                    for (var k = 0; k < keys.length; k++) {
                        entry.selectedKeys.push({ index: keys[k], time: prop.keyTime(keys[k]) });
                    }
                }
            } catch (e2) {}
        }
        result.selectedProperties.push(entry);
    }
    return result;
}

function selectLayersForCommand(comp, args) {
    var wanted = [];
    var i;
    if (args.selectLayerIds instanceof Array) {
        for (i = 0; i < args.selectLayerIds.length; i++) {
            wanted.push(resolveLayer(comp, { layerId: args.selectLayerIds[i] }, true));
        }
    }
    if (args.selectLayerNames instanceof Array) {
        for (i = 0; i < args.selectLayerNames.length; i++) {
            wanted.push(resolveLayer(comp, { layerName: args.selectLayerNames[i] }, true));
        }
    }
    if (args.selectLayerIndices instanceof Array) {
        for (i = 0; i < args.selectLayerIndices.length; i++) {
            wanted.push(resolveLayer(comp, { layerIndex: args.selectLayerIndices[i] }, true));
        }
    }
    if (wanted.length === 0) {
        return [];
    }
    for (i = 1; i <= comp.numLayers; i++) {
        comp.layer(i).selected = false;
    }
    var names = [];
    for (i = 0; i < wanted.length; i++) {
        wanted[i].selected = true;
        names.push(wanted[i].name);
    }
    return names;
}

function runMenuCommand(args) {
    var id = hasValue(args.commandId) ? Number(args.commandId) : 0;
    if (!id) {
        if (!hasValue(args.commandName)) {
            throw new Error("commandName or commandId is required.");
        }
        id = app.findMenuCommandId(String(args.commandName));
        if (!id) {
            throw new Error("No menu command named '" + args.commandName + "'. Names must match the menu text in After Effects' UI language exactly, including '...'.");
        }
    }
    var selected = [];
    var hasTargets = hasValue(args.compId) || hasValue(args.compName) || hasValue(args.compIndex) ||
        args.selectLayerIds || args.selectLayerNames || args.selectLayerIndices;
    if (hasTargets) {
        var comp = resolveComp(args);
        try {
            comp.openInViewer();
        } catch (e) {}
        if (hasValue(args.timeInSeconds)) {
            comp.time = Number(args.timeInSeconds);
        }
        selected = selectLayersForCommand(comp, args);
    }
    app.executeCommand(id);
    return { status: "success", commandId: id, commandName: args.commandName || null, selectedLayers: selected };
}

function collectExpressionErrors(group, comp, layer, results, depth, counter) {
    if (depth > 16 || counter.count > 20000) {
        return;
    }
    var n = 0;
    try {
        n = group.numProperties;
    } catch (e) {
        return;
    }
    for (var i = 1; i <= n; i++) {
        var prop = null;
        try {
            prop = group.property(i);
        } catch (e2) {}
        if (!prop) {
            continue;
        }
        counter.count++;
        if (isGroupProperty(prop)) {
            collectExpressionErrors(prop, comp, layer, results.length > 500 ? [] : results, depth + 1, counter);
            continue;
        }
        var expr = expressionStatus(prop, comp);
        if (expr && expr.expression !== "") {
            counter.expressions++;
            if (expr.error) {
                results.push({
                    composition: compSummary(comp),
                    layer: layerSummary(layer),
                    property: prop.name,
                    path: propertyPathOf(prop),
                    enabled: expr.enabled,
                    error: expr.error,
                    expression: expr.expression.length > 400 ? expr.expression.substring(0, 400) + "..." : expr.expression
                });
            }
        }
    }
}

function findExpressionErrors(args) {
    var comps = [];
    if (args.allComps) {
        for (var i = 1; i <= app.project.numItems; i++) {
            if (app.project.item(i) instanceof CompItem) {
                comps.push(app.project.item(i));
            }
        }
    } else {
        comps.push(resolveComp(args));
    }
    var results = [];
    var counter = { count: 0, expressions: 0 };
    for (var c = 0; c < comps.length; c++) {
        for (var l = 1; l <= comps[c].numLayers; l++) {
            collectExpressionErrors(comps[c].layer(l), comps[c], comps[c].layer(l), results, 0, counter);
        }
    }
    return {
        status: "success",
        compositionsChecked: comps.length,
        expressionsChecked: counter.expressions,
        errorCount: results.length,
        errors: results
    };
}

function runBatch(args) {
    if (!(args.commands instanceof Array) || args.commands.length === 0) {
        throw new Error("commands must be a non-empty array of { command, args }.");
    }
    var stopOnError = args.stopOnError !== false;
    var results = [];
    var failed = 0;
    for (var i = 0; i < args.commands.length; i++) {
        var step = args.commands[i] || {};
        var name = step.command;
        var entry = { step: i + 1, command: name };
        try {
            if (name === "batch" || name === "tryChange" || name === "undo" || !COMMANDS.hasOwnProperty(name)) {
                throw new Error("Unknown or disallowed command in batch: " + name);
            }
            var raw = COMMANDS[name](step.args || {});
            var parsed = raw;
            if (typeof raw === "string") {
                try {
                    parsed = JSON.parse(raw);
                } catch (parseError) {
                    parsed = { status: "success", raw: raw };
                }
            }
            entry.result = parsed;
            entry.ok = !(parsed && (parsed.status === "error" || parsed.success === false));
        } catch (error) {
            entry.ok = false;
            entry.result = { status: "error", message: error.toString() };
        }
        results.push(entry);
        if (!entry.ok) {
            failed++;
            if (stopOnError) {
                break;
            }
        }
    }
    var result = {
        status: failed > 0 ? "error" : "success",
        completed: results.length,
        total: args.commands.length,
        failed: failed,
        results: results
    };
    if (failed > 0) {
        result.message = "Step " + (function () {
            for (var j = 0; j < results.length; j++) { if (!results[j].ok) { return results[j].step; } }
            return "?";
        })() + " failed" + (stopOnError ? "; later steps were not run. Steps that ran are one undo step (Edit > Undo)." : ".");
    }
    return result;
}

// ---------------------------------------------------------------------------
// Composition overview, trial changes, undo, and copying animation
// ---------------------------------------------------------------------------

var BLEND_MODE_NAMES = ["NORMAL", "DISSOLVE", "DANCING_DISSOLVE", "DARKEN", "MULTIPLY", "COLOR_BURN", "CLASSIC_COLOR_BURN",
    "LINEAR_BURN", "DARKER_COLOR", "ADD", "LIGHTEN", "SCREEN", "COLOR_DODGE", "CLASSIC_COLOR_DODGE", "LINEAR_DODGE",
    "LIGHTER_COLOR", "OVERLAY", "SOFT_LIGHT", "HARD_LIGHT", "LINEAR_LIGHT", "VIVID_LIGHT", "PIN_LIGHT", "HARD_MIX",
    "DIFFERENCE", "CLASSIC_DIFFERENCE", "EXCLUSION", "SUBTRACT", "DIVIDE", "HUE", "SATURATION", "COLOR", "LUMINOSITY",
    "STENCIL_ALPHA", "STENCIL_LUMA", "SILHOUETE_ALPHA", "SILHOUETTE_LUMA", "ALPHA_ADD", "LUMINESCENT_PREMUL"];
var TRACK_MATTE_NAMES = ["NO_TRACK_MATTE", "ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED"];
var UNDO_COMMAND_ID = 16; // Edit > Undo

function collectAnimatedProperties(group, comp, animated, expressions, counter) {
    var n = 0;
    try {
        n = group.numProperties;
    } catch (e) {
        return;
    }
    for (var i = 1; i <= n && counter.count < counter.limit; i++) {
        var prop = null;
        try {
            prop = group.property(i);
        } catch (e2) {}
        if (!prop) {
            continue;
        }
        counter.count++;
        if (isGroupProperty(prop)) {
            collectAnimatedProperties(prop, comp, animated, expressions, counter);
            continue;
        }
        var numKeys = 0;
        try {
            numKeys = prop.numKeys;
        } catch (e3) {}
        if (numKeys > 0 && prop.matchName !== "ADBE Marker") {
            animated.push({
                name: prop.name,
                path: propertyPathOf(prop),
                numKeys: numKeys,
                firstKeyTime: prop.keyTime(1),
                lastKeyTime: prop.keyTime(numKeys)
            });
        }
        var expr = expressionStatus(prop, comp);
        if (expr && expr.expression !== "") {
            var entry = {
                name: prop.name,
                path: propertyPathOf(prop),
                enabled: expr.enabled,
                expression: expr.expression.length > 200 ? expr.expression.substring(0, 200) + "..." : expr.expression
            };
            if (expr.error) {
                entry.error = expr.error;
            }
            expressions.push(entry);
        }
    }
}

function describeLayerForOverview(layer, comp, includeProperties) {
    var info = layerSummary(layer);
    info.type = layerTypeName(layer);
    info.inPoint = layer.inPoint;
    info.outPoint = layer.outPoint;
    info.startTime = layer.startTime;
    info.enabled = layer.enabled;
    var flags = [];
    if (layer.solo) { flags.push("solo"); }
    if (layer.shy) { flags.push("shy"); }
    if (layer.locked) { flags.push("locked"); }
    try {
        if (layer.threeDLayer) { flags.push("3D"); }
        if (layer.adjustmentLayer) { flags.push("adjustment"); }
        if (layer.guideLayer) { flags.push("guide"); }
        if (layer.motionBlur) { flags.push("motionBlur"); }
        if (layer.timeRemapEnabled) { flags.push("timeRemap"); }
        if (layer.stretch !== 100) { info.stretch = layer.stretch; }
        if (!layer.hasVideo) { flags.push("noVideo"); }
        if (layer.hasAudio) { flags.push(layer.audioEnabled ? "audio" : "audioMuted"); }
    } catch (e) {}
    if (flags.length) {
        info.flags = flags;
    }
    try {
        var mode = enumName(BlendingMode, BLEND_MODE_NAMES, layer.blendingMode);
        if (mode && mode !== "NORMAL") { info.blendingMode = mode; }
    } catch (e2) {}
    try {
        var matte = enumName(TrackMatteType, TRACK_MATTE_NAMES, layer.trackMatteType);
        if (matte && matte !== "NO_TRACK_MATTE") { info.trackMatte = matte; }
    } catch (e3) {}
    if (layer.parent) {
        info.parent = layerSummary(layer.parent);
    }
    try {
        if (layer.source) {
            info.source = { id: layer.source.id, name: layer.source.name, type: itemTypeName(layer.source) };
        }
    } catch (e4) {}
    if (layer instanceof TextLayer) {
        try {
            var text = layer.property("ADBE Text Properties").property("ADBE Text Document").value.text;
            info.text = text.length > 200 ? text.substring(0, 200) + "..." : text;
        } catch (e5) {}
    }
    try {
        var effects = layer.property("ADBE Effect Parade");
        if (effects && effects.numProperties > 0) {
            info.effects = [];
            for (var i = 1; i <= effects.numProperties; i++) {
                var fx = effects.property(i);
                info.effects.push({ index: i, name: fx.name, matchName: fx.matchName, enabled: fx.enabled });
            }
        }
    } catch (e6) {}
    try {
        var masks = layer.property("ADBE Mask Parade");
        if (masks && masks.numProperties > 0) {
            info.masks = masks.numProperties;
        }
    } catch (e7) {}
    try {
        var markers = layer.property("ADBE Marker");
        if (markers && markers.numKeys > 0) {
            info.markers = markers.numKeys;
        }
    } catch (e8) {}
    if (includeProperties) {
        var animated = [];
        var expressions = [];
        collectAnimatedProperties(layer, comp, animated, expressions, { count: 0, limit: 5000 });
        if (animated.length) { info.animated = animated; }
        if (expressions.length) { info.expressions = expressions; }
    }
    return info;
}

function describeComp(args) {
    var comp = resolveComp(args);
    var includeProperties = args.includeAnimation !== false;
    var maxLayers = hasValue(args.maxLayers) ? Number(args.maxLayers) : 200;
    var result = {
        status: "success",
        composition: {
            id: comp.id,
            name: comp.name,
            width: comp.width,
            height: comp.height,
            pixelAspect: comp.pixelAspect,
            frameRate: comp.frameRate,
            duration: comp.duration,
            displayStartTime: comp.displayStartTime,
            workAreaStart: comp.workAreaStart,
            workAreaDuration: comp.workAreaDuration,
            currentTime: comp.time,
            backgroundColor: comp.bgColor,
            motionBlur: comp.motionBlur,
            numLayers: comp.numLayers,
            isActive: app.project.activeItem === comp
        },
        layers: []
    };
    try {
        var compMarkers = comp.markerProperty;
        if (compMarkers && compMarkers.numKeys > 0) {
            result.composition.markers = [];
            for (var m = 1; m <= compMarkers.numKeys && m <= 100; m++) {
                result.composition.markers.push({ time: compMarkers.keyTime(m), comment: compMarkers.keyValue(m).comment });
            }
        }
    } catch (e) {}
    for (var i = 1; i <= comp.numLayers && i <= maxLayers; i++) {
        result.layers.push(describeLayerForOverview(comp.layer(i), comp, includeProperties));
    }
    if (comp.numLayers > maxLayers) {
        result.truncated = true;
        result.note = "Only the first " + maxLayers + " layers are listed; raise maxLayers for more.";
    }
    return result;
}

function waitForPngFile(path, timeoutMs) {
    var file = new File(path);
    var start = new Date().getTime();
    while (new Date().getTime() - start < timeoutMs) {
        if (file.exists) {
            try {
                file.encoding = "BINARY";
                if (file.open("r")) {
                    var data = file.read();
                    file.close();
                    if (data.length > 12 && data.substring(data.length - 8, data.length - 4) === "IEND") {
                        return true;
                    }
                }
            } catch (e) {
                try { file.close(); } catch (e2) {}
            }
        }
        $.sleep(100);
    }
    return false;
}

function renderFramesTo(comp, frames, key, downsample) {
    var rendered = [];
    for (var i = 0; i < frames.length; i++) {
        var outputPath = frames[i][key];
        if (!outputPath) {
            continue;
        }
        renderFramePreview({ compId: comp.id, timeInSeconds: frames[i].time, outputPath: outputPath, downsample: downsample });
        if (!waitForPngFile(outputPath, 30000)) {
            throw new Error("After Effects did not finish rendering the frame at " + frames[i].time + "s.");
        }
        rendered.push(frames[i].time);
    }
    return rendered;
}

// Apply commands, render frames, then undo the whole change unless keep is true.
function tryChange(args) {
    if (!(args.frames instanceof Array) || args.frames.length === 0) {
        throw new Error("frames is required.");
    }
    var comp = resolveComp(args);
    var frames = [];
    for (var f = 0; f < args.frames.length; f++) {
        var frame = args.frames[f];
        frames.push({
            time: hasValue(frame.time) ? Number(frame.time) : comp.time,
            beforePath: frame.beforePath,
            afterPath: frame.afterPath
        });
    }
    var keep = !!args.keep;
    var result = { status: "success", composition: compSummary(comp), kept: keep };

    // Smaller default than preview: a trial returns two images per frame.
    var downsample = hasValue(args.downsample) ? Number(args.downsample) : Math.max(1, Math.ceil(comp.width / 960));
    renderFramesTo(comp, frames, "beforePath", downsample);

    app.beginUndoGroup("MCP: try-change");
    var batchResult;
    try {
        // A no-op edit so the undo group is never empty: undoing an empty group would undo the user's previous action.
        var originalComment = comp.comment;
        comp.comment = originalComment + " ";
        comp.comment = originalComment;
        batchResult = runBatch({ commands: args.commands, stopOnError: args.stopOnError });
    } finally {
        app.endUndoGroup();
    }
    result.batch = batchResult;

    try {
        result.renderedTimes = renderFramesTo(comp, frames, "afterPath", downsample);
    } finally {
        if (!keep) {
            app.executeCommand(UNDO_COMMAND_ID);
            result.reverted = true;
        }
    }
    if (batchResult.status === "error") {
        result.status = "error";
        result.message = batchResult.message + (keep ? " The steps that ran were kept." : " Everything was undone.");
    } else {
        result.message = keep
            ? "Change applied and kept (one undo step: 'MCP: try-change')."
            : "Change previewed and undone. Run the same commands with keep: true (or batch) to apply it.";
    }
    return result;
}

function undo(args) {
    var steps = hasValue(args.steps) ? Math.max(1, Math.min(50, Number(args.steps))) : 1;
    for (var i = 0; i < steps; i++) {
        app.executeCommand(UNDO_COMMAND_ID);
    }
    return { status: "success", undoneSteps: steps };
}

function isEffectPath(path) {
    return path.length >= 2 && path[0] === "ADBE Effect Parade" && typeof path[1] === "number";
}

function shouldExportProperty(prop, includeStatic, explicit) {
    var valueType = prop.propertyValueType;
    if (valueType === PropertyValueType.NO_VALUE || valueType === PropertyValueType.CUSTOM_VALUE) {
        return false;
    }
    if (!explicit && (prop.matchName === "ADBE Marker" || prop.matchName === "ADBE Text Document" && !prop.numKeys)) {
        return false;
    }
    if (prop.numKeys > 0) {
        return true;
    }
    try {
        if (prop.canSetExpression && prop.expression !== "") {
            return true;
        }
    } catch (e) {}
    if (explicit) {
        return true;
    }
    if (includeStatic) {
        try {
            return prop.isModified;
        } catch (e2) {}
    }
    return false;
}

function exportPropertyEntry(prop) {
    var path = propertyPathOf(prop);
    var entry = { name: prop.name, path: path };
    if (isEffectPath(path)) {
        entry.effectIndex = path[1];
        entry.subPath = path.slice(2);
    }
    try {
        if (prop.canSetExpression && prop.expression !== "") {
            entry.expression = prop.expression;
            entry.expressionEnabled = prop.expressionEnabled;
        }
    } catch (e) {}
    if (prop.numKeys > 0) {
        entry.keyframes = [];
        for (var k = 1; k <= prop.numKeys; k++) {
            var key = describeKeyframe(prop, k);
            delete key.selected;
            delete key.index;
            entry.keyframes.push(key);
        }
    } else {
        try {
            entry.value = serializeAeValue(prop.value, prop.propertyValueType);
        } catch (e2) {}
    }
    return entry;
}

function exportFromGroup(group, includeStatic, explicit, out, counter) {
    if (!isGroupProperty(group) && group.propertyDepth > 0) {
        if (shouldExportProperty(group, includeStatic, explicit)) {
            out.push(exportPropertyEntry(group));
        }
        return;
    }
    var n = 0;
    try {
        n = group.numProperties;
    } catch (e) {
        return;
    }
    for (var i = 1; i <= n && counter.count < 5000; i++) {
        var child = null;
        try {
            child = group.property(i);
        } catch (e2) {}
        if (!child) {
            continue;
        }
        counter.count++;
        if (isGroupProperty(child)) {
            exportFromGroup(child, includeStatic, false, out, counter);
        } else if (shouldExportProperty(child, includeStatic, false)) {
            out.push(exportPropertyEntry(child));
        }
    }
}

function exportAnimation(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, true);
    var includeStatic = !!args.includeStatic;
    var includeEffects = args.includeEffects !== false;
    var properties = [];
    var counter = { count: 0 };

    if (args.paths instanceof Array && args.paths.length > 0) {
        for (var p = 0; p < args.paths.length; p++) {
            var root = resolvePropertyFromPath(layer, args.paths[p]);
            if (isGroupProperty(root)) {
                exportFromGroup(root, includeStatic, false, properties, counter);
            } else {
                exportFromGroup(root, includeStatic, true, properties, counter);
            }
        }
    } else {
        exportFromGroup(layer, includeStatic, false, properties, counter);
    }

    var effects = [];
    var usedEffects = {};
    for (var u = 0; u < properties.length; u++) {
        if (properties[u].effectIndex) {
            usedEffects[properties[u].effectIndex] = true;
        }
    }
    var parade = layer.property("ADBE Effect Parade");
    if (parade) {
        for (var i = 1; i <= parade.numProperties; i++) {
            if (includeEffects || usedEffects[i]) {
                var fx = parade.property(i);
                effects.push({ index: i, name: fx.name, matchName: fx.matchName, enabled: fx.enabled });
            }
        }
    }
    if (!includeEffects) {
        // Keep only properties outside effects, plus effects that carry exported properties.
        var kept = [];
        for (var q = 0; q < properties.length; q++) {
            if (!properties[q].effectIndex || usedEffects[properties[q].effectIndex]) {
                kept.push(properties[q]);
            }
        }
        properties = kept;
    }

    return {
        status: "success",
        animation: {
            format: "ae-mcp-animation",
            version: 1,
            source: {
                composition: compSummary(comp),
                layer: layerSummary(layer),
                layerType: layerTypeName(layer),
                inPoint: layer.inPoint,
                frameRate: comp.frameRate
            },
            effects: effects,
            properties: properties
        }
    };
}

function collectTargetLayers(comp, args) {
    var layers = [];
    var i;
    if (args.targetLayerIds instanceof Array) {
        for (i = 0; i < args.targetLayerIds.length; i++) { layers.push(resolveLayer(comp, { layerId: args.targetLayerIds[i] }, true)); }
    }
    if (args.targetLayerNames instanceof Array) {
        for (i = 0; i < args.targetLayerNames.length; i++) { layers.push(resolveLayer(comp, { layerName: args.targetLayerNames[i] }, true)); }
    }
    if (args.targetLayerIndices instanceof Array) {
        for (i = 0; i < args.targetLayerIndices.length; i++) { layers.push(resolveLayer(comp, { layerIndex: args.targetLayerIndices[i] }, true)); }
    }
    if (layers.length === 0 && args.useSelection) {
        var selected = comp.selectedLayers;
        for (i = 0; i < selected.length; i++) { layers.push(selected[i]); }
    }
    if (layers.length === 0) {
        var single = resolveLayer(comp, args, false);
        if (single) { layers.push(single); }
    }
    if (layers.length === 0) {
        throw new Error("No target layers: give targetLayerIds, targetLayerNames, targetLayerIndices, a layer, or useSelection.");
    }
    return layers;
}

// Map each source effect to an effect on the target: reuse the nth effect with the same matchName, or add one.
function mapEffects(layer, effects, addMissing, warnings) {
    var map = {};
    var parade = layer.property("ADBE Effect Parade");
    var seen = {};
    for (var i = 0; i < effects.length; i++) {
        var spec = effects[i];
        seen[spec.matchName] = (seen[spec.matchName] || 0) + 1;
        var wanted = seen[spec.matchName];
        var found = null;
        var count = 0;
        for (var j = 1; j <= parade.numProperties; j++) {
            if (parade.property(j).matchName === spec.matchName) {
                count++;
                if (count === wanted) {
                    found = parade.property(j);
                    break;
                }
            }
        }
        if (!found && addMissing) {
            if (parade.canAddProperty(spec.matchName)) {
                found = parade.addProperty(spec.matchName);
                try { found.name = spec.name; } catch (e) {}
            } else {
                warnings.push("Effect '" + spec.name + "' (" + spec.matchName + ") is not installed or cannot be added.");
            }
        }
        if (found) {
            try { found.enabled = spec.enabled !== false; } catch (e2) {}
            map[spec.index] = found;
        }
    }
    return map;
}

function applyKeyframesFromData(prop, keyframes, offset, warnings) {
    var i;
    var indexes = [];
    for (i = 0; i < keyframes.length; i++) {
        var key = keyframes[i];
        prop.setValueAtTime(key.time + offset, toAeValue(prop, key.value, warnings));
        indexes.push(key.time + offset);
    }
    for (i = 0; i < keyframes.length; i++) {
        var data = keyframes[i];
        var index = findKeyIndexAtTime(prop, indexes[i]);
        if (index < 0) {
            continue;
        }
        try {
            applyKeyframeGraphOptions(prop, index, { interpolationIn: data.interpolationIn, interpolationOut: data.interpolationOut });
            var rest = {};
            if (data.easeIn && data.interpolationIn !== "hold") { rest.easeIn = data.easeIn; }
            if (data.easeOut && data.interpolationOut !== "hold") { rest.easeOut = data.easeOut; }
            if (data.temporalContinuous !== undefined) { rest.temporalContinuous = data.temporalContinuous; }
            if (data.temporalAutoBezier !== undefined) { rest.temporalAutoBezier = data.temporalAutoBezier; }
            if (data.spatialTangentsIn) { rest.spatialTangentsIn = data.spatialTangentsIn; rest.spatialTangentsOut = data.spatialTangentsOut; }
            if (data.spatialContinuous !== undefined) { rest.spatialContinuous = data.spatialContinuous; }
            if (data.spatialAutoBezier !== undefined) { rest.spatialAutoBezier = data.spatialAutoBezier; }
            applyKeyframeGraphOptions(prop, index, rest);
        } catch (e) {
            warnings.push("Easing on '" + prop.name + "' at " + indexes[i] + "s was not fully applied: " + e.toString());
        }
    }
    // Roving needs the neighbouring keys, so set it last.
    for (i = 0; i < keyframes.length; i++) {
        if (keyframes[i].roving) {
            var rovingIndex = findKeyIndexAtTime(prop, indexes[i]);
            try { if (rovingIndex > 0) { prop.setRovingAtKey(rovingIndex, true); } } catch (e2) {}
        }
    }
}

function applyAnimationToLayer(layer, animation, options, warnings) {
    var applied = 0;
    var skipped = [];
    var effectMap = mapEffects(layer, animation.effects || [], options.addMissingEffects, warnings);
    var offset = options.offset;
    if (options.timing !== "absolute") {
        offset += layer.inPoint - (animation.source ? animation.source.inPoint : 0);
    }
    var props = animation.properties || [];
    for (var i = 0; i < props.length; i++) {
        var entry = props[i];
        var prop = null;
        try {
            if (entry.effectIndex) {
                var effect = effectMap[entry.effectIndex];
                if (!effect) {
                    throw new Error("its effect is missing on this layer");
                }
                prop = resolvePropertyFromPath(effect, entry.subPath);
            } else {
                prop = resolvePropertyFromPath(layer, entry.path);
            }
            if (options.replaceKeyframes) {
                for (var r = prop.numKeys; r >= 1; r--) {
                    prop.removeKey(r);
                }
            }
            if (entry.keyframes && entry.keyframes.length) {
                applyKeyframesFromData(prop, entry.keyframes, offset, warnings);
            } else if (entry.value !== undefined && entry.value !== null) {
                if (prop.numKeys > 0) {
                    prop.setValueAtTime(layer.containingComp.time, toAeValue(prop, entry.value, warnings));
                } else {
                    prop.setValue(toAeValue(prop, entry.value, warnings));
                }
            }
            if (entry.expression !== undefined) {
                prop.expression = entry.expression;
                try { prop.expressionEnabled = entry.expressionEnabled !== false; } catch (e) {}
            }
            applied++;
        } catch (error) {
            skipped.push({ property: entry.name, path: entry.path, reason: error.toString() });
        }
    }
    return { layer: layerSummary(layer), applied: applied, skipped: skipped };
}

function applyAnimation(args) {
    var animation = args.animation;
    if (!animation || !(animation.properties instanceof Array)) {
        throw new Error("animation must be an object exported by save-animation or copy-animation.");
    }
    var comp = resolveComp(args);
    var layers = collectTargetLayers(comp, args);
    var options = {
        timing: args.timing === "absolute" ? "absolute" : "relative",
        offset: hasValue(args.timeOffset) ? Number(args.timeOffset) : 0,
        replaceKeyframes: args.replaceKeyframes !== false,
        addMissingEffects: args.addMissingEffects !== false
    };
    var warnings = [];
    var results = [];
    var skippedTotal = 0;
    for (var i = 0; i < layers.length; i++) {
        var r = applyAnimationToLayer(layers[i], animation, options, warnings);
        skippedTotal += r.skipped.length;
        results.push(r);
    }
    return {
        status: "success",
        composition: compSummary(comp),
        layers: results,
        message: "Applied to " + layers.length + " layer(s)" + (skippedTotal ? "; " + skippedTotal + " properties were skipped (see skipped)." : "."),
        warnings: warnings.length ? warnings : undefined
    };
}

function copyAnimation(args) {
    var exported = exportAnimation(args);
    var target = {
        timing: args.timing,
        timeOffset: args.timeOffset,
        replaceKeyframes: args.replaceKeyframes,
        addMissingEffects: args.addMissingEffects,
        targetLayerIds: args.targetLayerIds,
        targetLayerNames: args.targetLayerNames,
        targetLayerIndices: args.targetLayerIndices,
        useSelection: args.useSelection,
        animation: exported.animation
    };
    if (hasValue(args.targetCompId) || hasValue(args.targetCompName)) {
        target.compId = args.targetCompId;
        target.compName = args.targetCompName;
    } else {
        target.compId = exported.animation.source.composition.id;
    }
    var result = applyAnimation(target);
    result.copiedProperties = exported.animation.properties.length;
    result.copiedEffects = exported.animation.effects.length;
    return result;
}

// ---------------------------------------------------------------------------
// Importing, and new / open / close / save projects
// ---------------------------------------------------------------------------

var IMPORT_AS = { footage: "FOOTAGE", comp: "COMP", compCroppedLayers: "COMP_CROPPED_LAYERS", project: "PROJECT" };

// Find or create a project-panel folder from a path like "Footage/Shots".
function findOrCreateProjectFolder(folderPath) {
    var parts = String(folderPath).split("/");
    var parent = app.project.rootFolder;
    for (var p = 0; p < parts.length; p++) {
        var name = parts[p];
        if (name === "") {
            continue;
        }
        var found = null;
        for (var i = 1; i <= parent.numItems; i++) {
            var candidate = parent.item(i);
            if (candidate instanceof FolderItem && candidate.name === name) {
                found = candidate;
                break;
            }
        }
        if (!found) {
            found = app.project.items.addFolder(name);
            found.parentFolder = parent;
        }
        parent = found;
    }
    return parent;
}

function findItemForFile(file) {
    var target = file.fsName.toLowerCase();
    for (var i = 1; i <= app.project.numItems; i++) {
        var item = app.project.item(i);
        try {
            if (item instanceof FootageItem && item.file && item.file.fsName.toLowerCase() === target) {
                return item;
            }
        } catch (e) {}
    }
    return null;
}

function describeImportedItem(item) {
    var info = { id: item.id, name: item.name, type: itemTypeName(item) };
    try { info.folder = item.parentFolder === app.project.rootFolder ? null : item.parentFolder.name; } catch (e) {}
    try {
        if (item.file) { info.file = item.file.fsName; }
    } catch (e2) {}
    try {
        if (item instanceof AVItem) {
            info.width = item.width;
            info.height = item.height;
            info.duration = item.duration;
            info.frameRate = item.frameRate;
            info.hasVideo = item.hasVideo;
            info.hasAudio = item.hasAudio;
        }
    } catch (e3) {}
    try {
        if (item instanceof FootageItem && item.mainSource instanceof FileSource) {
            info.isStill = item.mainSource.isStill;
        }
    } catch (e4) {}
    return info;
}

function chooseFilesWithDialog(multi) {
    var picked = File.openDialog("Choose files to import into After Effects", undefined, multi);
    if (!picked) {
        return [];
    }
    return (picked instanceof Array) ? picked : [picked];
}

function collectFolderFiles(folder, recursive, extensions, out) {
    var entries = folder.getFiles();
    for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (entry instanceof Folder) {
            if (recursive) {
                collectFolderFiles(entry, recursive, extensions, out);
            }
            continue;
        }
        var name = entry.name;
        if (name.charAt(0) === ".") {
            continue;
        }
        if (extensions) {
            var dot = name.lastIndexOf(".");
            var ext = dot >= 0 ? name.substring(dot + 1).toLowerCase() : "";
            if (!extensions[ext]) {
                continue;
            }
        }
        out.push(entry);
    }
    return out;
}

function importOneFile(file, args) {
    if (args.skipDuplicates !== false) {
        var existing = findItemForFile(file);
        if (existing) {
            return { item: existing, reused: true };
        }
    }
    var options = new ImportOptions(file);
    if (args.sequence) {
        options.sequence = true;
        if (args.forceAlphabetical) {
            options.forceAlphabetical = true;
        }
    }
    if (hasValue(args.importAs)) {
        var typeName = IMPORT_AS[args.importAs];
        if (!typeName || !options.canImportAs(ImportAsType[typeName])) {
            throw new Error("'" + file.name + "' cannot be imported as " + args.importAs + ".");
        }
        options.importAs = ImportAsType[typeName];
    }
    var item = app.project.importFile(options);
    return { item: item, reused: false };
}

function importFootage(args) {
    var files = [];
    var i;
    if (args.useDialog) {
        files = chooseFilesWithDialog(!args.sequence);
        if (files.length === 0) {
            return { status: "error", message: "No files were chosen in the dialog." };
        }
    }
    if (hasValue(args.filePath)) {
        files.push(new File(args.filePath));
    }
    if (args.filePaths instanceof Array) {
        for (i = 0; i < args.filePaths.length; i++) {
            files.push(new File(args.filePaths[i]));
        }
    }
    if (hasValue(args.folderPath)) {
        var folder = new Folder(args.folderPath);
        if (!folder.exists) {
            throw new Error("Folder not found: " + args.folderPath);
        }
        var extensions = null;
        if (args.extensions instanceof Array && args.extensions.length > 0) {
            extensions = {};
            for (i = 0; i < args.extensions.length; i++) {
                extensions[String(args.extensions[i]).replace(/^\./, "").toLowerCase()] = true;
            }
        }
        var found = collectFolderFiles(folder, !!args.recursive, extensions, []);
        found.sort(function (a, b) { return a.fsName < b.fsName ? -1 : (a.fsName > b.fsName ? 1 : 0); });
        if (args.sequence) {
            // A folder imported as a sequence: give After Effects the first frame.
            if (found.length > 0) { files.push(found[0]); }
        } else {
            for (i = 0; i < found.length; i++) { files.push(found[i]); }
        }
    }
    if (files.length === 0) {
        throw new Error("Nothing to import: give filePath, filePaths, folderPath or useDialog: true.");
    }

    var targetFolder = hasValue(args.projectFolder) ? findOrCreateProjectFolder(args.projectFolder) : null;
    var comp = args.addToComp ? resolveComp(args) : null;
    var imported = [];
    var failed = [];
    var layers = [];
    var startTime = hasValue(args.startTime) ? Number(args.startTime) : 0;

    for (i = 0; i < files.length; i++) {
        var file = files[i];
        try {
            if (!file.exists) {
                throw new Error("File not found");
            }
            var outcome = importOneFile(file, args);
            var item = outcome.item;
            if (files.length === 1 && hasValue(args.itemName)) {
                item.name = String(args.itemName);
            }
            if (targetFolder && !outcome.reused) {
                item.parentFolder = targetFolder;
            }
            try {
                if (item instanceof FootageItem) {
                    if (hasValue(args.conformFrameRate)) { item.mainSource.conformFrameRate = Number(args.conformFrameRate); }
                    if (hasValue(args.loop)) { item.mainSource.loop = Number(args.loop); }
                }
            } catch (interpretError) {}
            var info = describeImportedItem(item);
            info.source = file.fsName;
            if (outcome.reused) {
                info.reused = true;
            }
            imported.push(info);

            if (comp && item instanceof AVItem) {
                var layer = comp.layers.add(item);
                layer.startTime = startTime;
                if (args.sequenceInComp) {
                    startTime = layer.outPoint;
                }
                layers.push(layerSummary(layer));
            }
        } catch (error) {
            failed.push({ file: file.fsName, error: error.toString() });
        }
    }

    var result = {
        status: imported.length > 0 ? "success" : "error",
        imported: imported,
        failed: failed.length ? failed : undefined
    };
    if (comp) {
        result.composition = compSummary(comp);
        result.layers = layers;
    }
    if (imported.length === 0) {
        result.message = "Nothing was imported." + (failed.length ? " First error: " + failed[0].error : "");
    } else if (failed.length) {
        result.message = imported.length + " imported, " + failed.length + " failed.";
    }
    return result;
}

function withAepExtension(path) {
    return /\.aep[x]?$/i.test(path) ? path : path + ".aep";
}

function ensureParentFolder(file) {
    var parent = file.parent;
    if (parent && !parent.exists && !parent.create()) {
        throw new Error("Could not create the folder " + parent.fsName);
    }
}

function saveProjectTo(path, overwrite) {
    var file = new File(withAepExtension(path));
    var current = app.project.file;
    var sameAsCurrent = current && current.fsName.toLowerCase() === file.fsName.toLowerCase();
    if (file.exists && !sameAsCurrent && !overwrite) {
        throw new Error("A file already exists at " + file.fsName + ". Pass overwrite: true to replace it, or choose another path.");
    }
    ensureParentFolder(file);
    if (!app.project.save(file)) {
        throw new Error("After Effects did not save to " + file.fsName + ".");
    }
    return app.project.file ? app.project.file.fsName : file.fsName;
}

function saveProject(args) {
    var target = args.filePath;
    if (args.useDialog) {
        var picked = File.saveDialog("Save the After Effects project as", "After Effects Project:*.aep");
        if (!picked) {
            return { status: "error", message: "No location was chosen in the dialog; nothing was saved." };
        }
        target = picked.fsName;
    }
    var savedPath;
    if (hasValue(target)) {
        savedPath = saveProjectTo(target, !!args.overwrite || !!args.useDialog);
    } else if (app.project.file) {
        app.project.save();
        savedPath = app.project.file.fsName;
    } else {
        throw new Error("The project has never been saved. Give filePath (for example C:/Projects/Promo/promo.aep) or useDialog: true.");
    }
    return { status: "success", path: savedPath };
}

// Deal with unsaved changes before the project is replaced: save, discard or refuse.
function handleUnsavedChanges(mode) {
    var project = app.project;
    if (!project || !project.dirty) {
        return "clean";
    }
    if (mode === "save") {
        if (!project.file) {
            throw new Error("The current project has unsaved changes and has never been saved. Save it first with save-project (filePath), or pass unsavedChanges: 'discard'.");
        }
        project.save();
        return "saved";
    }
    if (mode === "discard") {
        return "discarded";
    }
    throw new Error("The current project has unsaved changes. Pass unsavedChanges: 'save' or 'discard'.");
}

function currentProjectSummary() {
    return {
        name: app.project.file ? app.project.file.name : "Untitled Project",
        path: app.project.file ? app.project.file.fsName : null,
        numItems: app.project.numItems
    };
}

function newProject(args) {
    var previous = handleUnsavedChanges(args.unsavedChanges);
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.newProject();
    if (hasValue(args.bitsPerChannel)) {
        app.project.bitsPerChannel = Number(args.bitsPerChannel);
    }
    var result = { status: "success", previousProject: previous, project: null };
    if (hasValue(args.savePath)) {
        saveProjectTo(args.savePath, !!args.overwrite);
    }
    result.project = currentProjectSummary();
    return result;
}

function openProject(args) {
    var path = args.filePath;
    if (args.useDialog) {
        var picked = File.openDialog("Open an After Effects project", "After Effects Project:*.aep;*.aepx", false);
        if (!picked) {
            return { status: "error", message: "No project was chosen in the dialog." };
        }
        path = picked.fsName;
    }
    if (!hasValue(path)) {
        throw new Error("filePath is required (or useDialog: true).");
    }
    var file = new File(path);
    if (!file.exists) {
        throw new Error("Project not found: " + file.fsName);
    }
    var previous = handleUnsavedChanges(args.unsavedChanges);
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    var opened = app.open(file);
    if (!opened) {
        throw new Error("After Effects could not open " + file.fsName + ".");
    }
    return { status: "success", previousProject: previous, project: currentProjectSummary() };
}

function closeProject(args) {
    var previous = handleUnsavedChanges(args.unsavedChanges);
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    return { status: "success", previousProject: previous, message: "Project closed; After Effects now has an empty untitled project." };
}

// ---------------------------------------------------------------------------
// Any object: read and set attributes, call methods (the After Effects object model)
// ---------------------------------------------------------------------------

// Attributes whose numbers are After Effects enums, so they can be read and set by name.
var ENUM_ATTRIBUTES = {
    blendingMode: "BlendingMode",
    trackMatteType: "TrackMatteType",
    quality: "LayerQuality",
    samplingQuality: "LayerSamplingQuality",
    frameBlendingType: "FrameBlendingType",
    autoOrient: "AutoOrientType",
    lightType: "LightType",
    alphaMode: "AlphaMode",
    fieldSeparationType: "FieldSeparationType",
    pulldownPhase: "PulldownPhase",
    status: "RQItemStatus",
    logType: "LogType",
    timeDisplayType: "TimeDisplayType",
    feetFramesFilmType: "FeetFramesFilmType",
    framesCountType: "FramesCountType",
    footageTimecodeDisplayStartType: "FootageTimecodeDisplayStartType",
    gpuAccelType: "GpuAccelType",
    toolType: "ToolType",
    propertyValueType: "PropertyValueType",
    propertyType: "PropertyType"
};

// Methods that could lose work without the safeguards of the dedicated tools.
var BLOCKED_METHODS = { project: { close: "use close-project", save: "use save-project" } };

function enumObjectByName(name) {
    try {
        return $.global[name] || null;
    } catch (e) {
        return null;
    }
}

function enumKeyFor(enumObject, value) {
    try {
        var names = enumObject.reflect.properties;
        for (var i = 0; i < names.length; i++) {
            var key = names[i].name;
            if (key !== "reflect" && key !== "__proto__" && enumObject[key] === value) {
                return key;
            }
        }
    } catch (e) {}
    return null;
}

function parseEnumValue(attributeName, value) {
    if (typeof value !== "string") {
        return { matched: false };
    }
    var dot = value.indexOf(".");
    var enumName = dot > 0 ? value.substring(0, dot) : ENUM_ATTRIBUTES[attributeName];
    var key = dot > 0 ? value.substring(dot + 1) : value;
    if (!enumName) {
        return { matched: false };
    }
    var enumObject = enumObjectByName(enumName);
    if (!enumObject) {
        return { matched: false };
    }
    var normalized = String(key).toUpperCase().replace(/[\s-]+/g, "_");
    if (enumObject[normalized] !== undefined) {
        return { matched: true, value: enumObject[normalized] };
    }
    if (dot > 0 || ENUM_ATTRIBUTES[attributeName]) {
        throw new Error("'" + value + "' is not a value of " + enumName + ". Valid: " + listEnumKeys(enumObject).join(", "));
    }
    return { matched: false };
}

function listEnumKeys(enumObject) {
    var keys = [];
    try {
        var names = enumObject.reflect.properties;
        for (var i = 0; i < names.length; i++) {
            if (names[i].name !== "reflect" && names[i].name !== "__proto__") {
                keys.push(names[i].name);
            }
        }
    } catch (e) {}
    return keys;
}

function resolveProjectItem(args) {
    var item = null;
    if (hasValue(args.itemId)) {
        item = app.project.itemByID(Number(args.itemId));
    } else if (hasValue(args.itemName)) {
        for (var i = 1; i <= app.project.numItems; i++) {
            if (app.project.item(i).name === args.itemName) {
                item = app.project.item(i);
                break;
            }
        }
    } else if (hasValue(args.itemIndex)) {
        item = app.project.item(Number(args.itemIndex));
    }
    if (!item) {
        throw new Error("Project item not found. Give itemId, itemName or itemIndex (see get-project-info).");
    }
    return item;
}

function resolveObjectTarget(args) {
    var kind = args.target;
    var rq;
    switch (kind) {
        case "app":
            return app;
        case "project":
            return app.project;
        case "item":
            return resolveProjectItem(args);
        case "comp":
            return resolveComp(args);
        case "layer":
            return resolveLayer(resolveComp(args), args, true);
        case "property":
            return resolveTargetProperty(args).property;
        case "renderQueue":
            return app.project.renderQueue;
        case "renderQueueItem":
            rq = app.project.renderQueue;
            if (!hasValue(args.rqIndex) || args.rqIndex < 1 || args.rqIndex > rq.numItems) {
                throw new Error("rqIndex must be between 1 and " + rq.numItems + ".");
            }
            return rq.item(Number(args.rqIndex));
        case "outputModule":
            rq = app.project.renderQueue;
            if (!hasValue(args.rqIndex) || args.rqIndex < 1 || args.rqIndex > rq.numItems) {
                throw new Error("rqIndex must be between 1 and " + rq.numItems + ".");
            }
            return rq.item(Number(args.rqIndex)).outputModule(hasValue(args.omIndex) ? Number(args.omIndex) : 1);
        case "footageSource":
            var footage = resolveProjectItem(args);
            if (!(footage instanceof FootageItem)) {
                throw new Error("'" + footage.name + "' is not footage.");
            }
            return footage.mainSource;
        case "viewer":
            if (!app.activeViewer) {
                throw new Error("No viewer is active.");
            }
            return app.activeViewer;
        default:
            throw new Error("Unknown target '" + kind + "'.");
    }
}

function isItemObject(v) {
    return v instanceof CompItem || v instanceof FootageItem || v instanceof FolderItem;
}

function isLayerObject(v) {
    return v instanceof AVLayer || v instanceof TextLayer || v instanceof ShapeLayer || v instanceof CameraLayer || v instanceof LightLayer;
}

function isPropertyObject(v) {
    return v instanceof Property || v instanceof PropertyGroup || v instanceof MaskPropertyGroup;
}

function summarizeValue(value, attributeName, depth) {
    if (value === undefined || value === null) {
        return null;
    }
    var type = typeof value;
    if (type === "number" && attributeName && ENUM_ATTRIBUTES[attributeName]) {
        var enumObject = enumObjectByName(ENUM_ATTRIBUTES[attributeName]);
        var key = enumObject ? enumKeyFor(enumObject, value) : null;
        return key ? ENUM_ATTRIBUTES[attributeName] + "." + key : value;
    }
    if (type === "number" || type === "string" || type === "boolean") {
        return value;
    }
    if (type === "function") {
        return undefined;
    }
    if (value instanceof Array) {
        var list = [];
        for (var i = 0; i < value.length && i < 100; i++) {
            list.push(summarizeValue(value[i], null, (depth || 0) + 1));
        }
        return list;
    }
    try {
        if (value instanceof File || value instanceof Folder) {
            return { file: value.fsName };
        }
        if (isItemObject(value)) {
            return { item: { id: value.id, name: value.name, type: itemTypeName(value) } };
        }
        if (isLayerObject(value)) {
            return { layer: layerSummary(value) };
        }
        if (isPropertyObject(value)) {
            return { property: { name: value.name, matchName: value.matchName, path: propertyPathOf(value) } };
        }
        if (value === app.project) {
            return { project: currentProjectSummary() };
        }
    } catch (e) {}
    if ((depth || 0) < 1) {
        try {
            var text = JSON.stringify(value);
            if (text && text.length < 2000) {
                return JSON.parse(text);
            }
        } catch (e2) {}
    }
    var str = String(value);
    return str.length > 300 ? str.substring(0, 300) + "..." : str;
}

// Arguments for set-attributes and call-method may refer to After Effects objects.
function resolveArgument(arg, baseArgs) {
    if (arg === null || typeof arg !== "object" || arg instanceof Array) {
        if (arg instanceof Array) {
            var list = [];
            for (var i = 0; i < arg.length; i++) {
                list.push(resolveArgument(arg[i], baseArgs));
            }
            return list;
        }
        return arg;
    }
    if (arg.hasOwnProperty("$item")) {
        var ref = arg.$item;
        return resolveProjectItem(typeof ref === "number" ? { itemId: ref } : { itemName: ref });
    }
    if (arg.hasOwnProperty("$comp")) {
        var compRef = arg.$comp;
        return resolveComp(typeof compRef === "number" ? { compId: compRef } : { compName: compRef });
    }
    if (arg.hasOwnProperty("$layer")) {
        var layerRef = arg.$layer;
        var layerArgs = typeof layerRef === "number" ? { layerId: layerRef } : (typeof layerRef === "string" ? { layerName: layerRef } : layerRef);
        var compArgs = {};
        var k;
        for (k in baseArgs) { if (baseArgs.hasOwnProperty(k) && /^comp/.test(k)) { compArgs[k] = baseArgs[k]; } }
        for (k in layerArgs) { if (layerArgs.hasOwnProperty(k)) { compArgs[k] = layerArgs[k]; } }
        return resolveLayer(resolveComp(compArgs), compArgs, true);
    }
    if (arg.hasOwnProperty("$property")) {
        var propArgs = {};
        for (var p in baseArgs) { if (baseArgs.hasOwnProperty(p) && /^(comp|layer)/.test(p)) { propArgs[p] = baseArgs[p]; } }
        propArgs.path = arg.$property;
        return resolveTargetProperty(propArgs).property;
    }
    if (arg.hasOwnProperty("$file")) {
        return new File(arg.$file);
    }
    if (arg.hasOwnProperty("$folder")) {
        return new Folder(arg.$folder);
    }
    if (arg.hasOwnProperty("$enum")) {
        var parsed = parseEnumValue("", String(arg.$enum));
        if (!parsed.matched) {
            throw new Error("Unknown enum value " + arg.$enum + "; write it as EnumName.VALUE, e.g. BlendingMode.SCREEN.");
        }
        return parsed.value;
    }
    if (arg.hasOwnProperty("$marker")) {
        var spec = arg.$marker || {};
        var marker = new MarkerValue(spec.comment || "");
        if (hasValue(spec.duration)) { marker.duration = Number(spec.duration); }
        if (hasValue(spec.chapter)) { marker.chapter = spec.chapter; }
        if (hasValue(spec.url)) { marker.url = spec.url; }
        if (hasValue(spec.label)) { marker.label = Number(spec.label); }
        return marker;
    }
    if (arg.hasOwnProperty("$ease")) {
        return new KeyframeEase(Number(arg.$ease.speed || 0), Number(arg.$ease.influence || 33.333));
    }
    return arg;
}

function reflectNames(obj, kind) {
    var names = [];
    try {
        var list = kind === "methods" ? obj.reflect.methods : obj.reflect.properties;
        for (var i = 0; i < list.length; i++) {
            var name = list[i].name;
            if (name !== "reflect" && name !== "__proto__" && name !== "constructor" && name.charAt(0) !== "_") {
                names.push(name);
            }
        }
    } catch (e) {}
    return names;
}

function objectLabel(obj, kind) {
    try {
        if (isLayerObject(obj)) { return { kind: kind, layer: layerSummary(obj) }; }
        if (isItemObject(obj)) { return { kind: kind, item: { id: obj.id, name: obj.name, type: itemTypeName(obj) } }; }
        if (isPropertyObject(obj)) { return { kind: kind, property: { name: obj.name, path: propertyPathOf(obj) } }; }
    } catch (e) {}
    return { kind: kind };
}

function getAttributes(args) {
    var obj = resolveObjectTarget(args);
    var names = (args.names instanceof Array && args.names.length) ? args.names : reflectNames(obj, "properties");
    var attributes = {};
    var unreadable = [];
    for (var i = 0; i < names.length; i++) {
        var name = names[i];
        try {
            var value = obj[name];
            if (typeof value === "function") {
                continue;
            }
            var summary = summarizeValue(value, name, 0);
            if (summary !== undefined) {
                attributes[name] = summary;
            }
        } catch (e) {
            unreadable.push(name);
        }
    }
    var result = { status: "success", target: objectLabel(obj, args.target), attributes: attributes };
    if (unreadable.length) {
        result.unreadable = unreadable;
    }
    if (args.includeMethods !== false) {
        result.methods = reflectNames(obj, "methods");
    }
    return result;
}

function setAttributes(args) {
    if (args.target === "app") {
        throw new Error("Application attributes cannot be set here.");
    }
    if (!args.attributes || typeof args.attributes !== "object") {
        throw new Error("attributes must be an object, e.g. { \"blendingMode\": \"SCREEN\", \"shy\": true }.");
    }
    var obj = resolveObjectTarget(args);
    var known = {};
    var props = reflectNames(obj, "properties");
    for (var i = 0; i < props.length; i++) {
        known[props[i]] = true;
    }
    var changed = {};
    var failed = [];
    for (var name in args.attributes) {
        if (!args.attributes.hasOwnProperty(name)) {
            continue;
        }
        try {
            if (!known[name] && obj[name] === undefined) {
                throw new Error("no such attribute");
            }
            var raw = args.attributes[name];
            var enumValue = parseEnumValue(name, raw);
            var value = enumValue.matched ? enumValue.value : resolveArgument(raw, args);
            var before = summarizeValue(obj[name], name, 0);
            obj[name] = value;
            changed[name] = { before: before, after: summarizeValue(obj[name], name, 0) };
        } catch (e) {
            failed.push({ attribute: name, error: e.toString() });
        }
    }
    var result = { status: failed.length && !hasKeys(changed) ? "error" : "success", target: objectLabel(obj, args.target), changed: changed };
    if (failed.length) {
        result.failed = failed;
        result.message = failed.length + " attribute(s) were not set" + (props.length ? ". Settable names come from get-attributes." : ".");
    }
    return result;
}

function callMethod(args) {
    if (args.target === "app") {
        throw new Error("Application methods are not available here; use run-menu-command or the dedicated tools.");
    }
    if (!hasValue(args.method)) {
        throw new Error("method is required (see the methods list from get-attributes).");
    }
    var blocked = BLOCKED_METHODS[args.target] && BLOCKED_METHODS[args.target][args.method];
    if (blocked) {
        throw new Error("'" + args.method + "' is not available here: " + blocked + ".");
    }
    var obj = resolveObjectTarget(args);
    var fn = obj[args.method];
    if (typeof fn !== "function") {
        throw new Error("'" + args.method + "' is not a method of this " + args.target + ". Methods: " + reflectNames(obj, "methods").join(", "));
    }
    var callArgs = resolveArgument(args.args instanceof Array ? args.args : [], args);
    var value;
    switch (callArgs.length) {
        case 0: value = obj[args.method](); break;
        case 1: value = obj[args.method](callArgs[0]); break;
        case 2: value = obj[args.method](callArgs[0], callArgs[1]); break;
        case 3: value = obj[args.method](callArgs[0], callArgs[1], callArgs[2]); break;
        case 4: value = obj[args.method](callArgs[0], callArgs[1], callArgs[2], callArgs[3]); break;
        case 5: value = obj[args.method](callArgs[0], callArgs[1], callArgs[2], callArgs[3], callArgs[4]); break;
        case 6: value = obj[args.method](callArgs[0], callArgs[1], callArgs[2], callArgs[3], callArgs[4], callArgs[5]); break;
        default: value = fn.apply(obj, callArgs);
    }
    return { status: "success", target: objectLabel(obj, args.target), method: args.method, returned: summarizeValue(value, null, 0) };
}

// ---------------------------------------------------------------------------
// Layers of every kind, selection, fonts, render queue
// ---------------------------------------------------------------------------

function addLayer(args) {
    var comp = resolveComp(args);
    var type = args.type;
    var name = hasValue(args.name) ? String(args.name) : null;
    var center = [comp.width / 2, comp.height / 2];
    var duration = hasValue(args.duration) ? Number(args.duration) : comp.duration;
    var layer;
    switch (type) {
        case "null":
            layer = comp.layers.addNull(duration);
            break;
        case "camera":
            layer = comp.layers.addCamera(name || "Camera", center);
            break;
        case "light":
            layer = comp.layers.addLight(name || "Light", center);
            if (hasValue(args.lightType)) {
                layer.lightType = parseEnumValue("lightType", args.lightType).value;
            }
            break;
        case "text":
            layer = comp.layers.addText(hasValue(args.text) ? String(args.text) : "");
            break;
        case "boxText":
            var box = (args.boxSize instanceof Array) ? args.boxSize : [comp.width * 0.8, comp.height * 0.5];
            layer = comp.layers.addBoxText(box, hasValue(args.text) ? String(args.text) : "");
            break;
        case "shape":
            layer = comp.layers.addShape();
            break;
        case "solid":
        case "adjustment":
            var color = (args.color instanceof Array) ? args.color : (type === "adjustment" ? [1, 1, 1] : [0.5, 0.5, 0.5]);
            layer = comp.layers.addSolid(color, name || (type === "adjustment" ? "Adjustment Layer" : "Solid"),
                hasValue(args.width) ? Number(args.width) : comp.width,
                hasValue(args.height) ? Number(args.height) : comp.height,
                comp.pixelAspect, duration);
            if (type === "adjustment") {
                layer.adjustmentLayer = true;
            }
            break;
        case "item":
            var item = resolveProjectItem(args);
            layer = hasValue(args.duration) ? comp.layers.add(item, duration) : comp.layers.add(item);
            break;
        default:
            throw new Error("type must be null, camera, light, text, boxText, shape, solid, adjustment or item.");
    }
    if (name && type !== "camera" && type !== "light") {
        layer.name = name;
    }
    if (hasValue(args.startTime)) {
        layer.startTime = Number(args.startTime);
    }
    if (args.threeD && type !== "camera" && type !== "light") {
        layer.threeDLayer = true;
    }
    if (args.position instanceof Array) {
        layer.property("ADBE Transform Group").property("ADBE Position").setValue(args.position);
    }
    if (hasValue(args.parentLayerId) || hasValue(args.parentLayerName)) {
        layer.parent = resolveLayer(comp, { layerId: args.parentLayerId, layerName: args.parentLayerName }, true);
    }
    if (hasValue(args.placeAbove) || hasValue(args.placeBelow)) {
        var anchor = resolveLayer(comp, typeof (args.placeAbove || args.placeBelow) === "number"
            ? { layerId: args.placeAbove || args.placeBelow } : { layerName: args.placeAbove || args.placeBelow }, true);
        if (hasValue(args.placeAbove)) { layer.moveBefore(anchor); } else { layer.moveAfter(anchor); }
    }
    var result = { status: "success", composition: compSummary(comp), layer: layerSummary(layer) };
    result.layer.type = layerTypeName(layer);
    return result;
}

function setSelection(args) {
    var result = { status: "success" };
    var i;
    if (args.projectItems instanceof Array) {
        for (i = 1; i <= app.project.numItems; i++) {
            app.project.item(i).selected = false;
        }
        for (i = 0; i < args.projectItems.length; i++) {
            var ref = args.projectItems[i];
            resolveProjectItem(typeof ref === "number" ? { itemId: ref } : { itemName: ref }).selected = true;
        }
        result.projectItems = args.projectItems.length;
    }
    var needsComp = args.layers || args.properties || hasValue(args.timeInSeconds) || args.openInViewer ||
        hasValue(args.workAreaStart) || hasValue(args.workAreaDuration) || args.clearLayers;
    if (!needsComp) {
        return result;
    }
    var comp = resolveComp(args);
    result.composition = compSummary(comp);
    if (args.openInViewer !== false) {
        try { comp.openInViewer(); } catch (e) {}
    }
    if (hasValue(args.timeInSeconds)) {
        comp.time = Number(args.timeInSeconds);
        result.currentTime = comp.time;
    }
    if (hasValue(args.workAreaStart)) {
        comp.workAreaStart = Number(args.workAreaStart);
    }
    if (hasValue(args.workAreaDuration)) {
        comp.workAreaDuration = Number(args.workAreaDuration);
    }
    if (args.layers instanceof Array || args.clearLayers) {
        for (i = 1; i <= comp.numLayers; i++) {
            comp.layer(i).selected = false;
        }
        var selected = [];
        var refs = args.layers || [];
        for (i = 0; i < refs.length; i++) {
            var layer = resolveLayer(comp, typeof refs[i] === "number" ? { layerId: refs[i] } : { layerName: refs[i] }, true);
            layer.selected = true;
            selected.push(layer.name);
        }
        result.selectedLayers = selected;
    }
    if (args.properties instanceof Array) {
        var props = [];
        for (i = 0; i < args.properties.length; i++) {
            var spec = args.properties[i];
            var propArgs = { compId: comp.id, layerId: spec.layerId, layerName: spec.layerName, layerIndex: spec.layerIndex, path: spec.path };
            var prop = resolveTargetProperty(propArgs).property;
            prop.selected = true;
            if (spec.keyIndices instanceof Array && !isGroupProperty(prop)) {
                for (var k = 0; k < spec.keyIndices.length; k++) {
                    prop.setSelectedAtKey(Number(spec.keyIndices[k]), true);
                }
            }
            props.push(propertyPathOf(prop));
        }
        result.selectedProperties = props;
    }
    return result;
}

function listFonts(args) {
    if (!app.fonts) {
        throw new Error("Listing fonts needs After Effects 24.0 or later.");
    }
    var search = hasValue(args.search) ? String(args.search).toLowerCase() : null;
    var limit = hasValue(args.limit) ? Number(args.limit) : 200;
    var fonts = [];
    var total = 0;
    var groups = app.fonts.allFonts;
    for (var g = 0; g < groups.length; g++) {
        var group = groups[g];
        for (var f = 0; f < group.length; f++) {
            var font = group[f];
            var entry = { postScriptName: font.postScriptName, family: font.familyName, style: font.styleName };
            var haystack = (entry.postScriptName + " " + entry.family + " " + entry.style).toLowerCase();
            if (search && haystack.indexOf(search) < 0) {
                continue;
            }
            total++;
            if (fonts.length < limit) {
                fonts.push(entry);
            }
        }
    }
    return { status: "success", matched: total, returned: fonts.length, fonts: fonts,
        note: "Use postScriptName as the font in Source Text (set-property)." };
}

function getRenderQueue(args) {
    var rq = app.project.renderQueue;
    var items = [];
    for (var i = 1; i <= rq.numItems; i++) {
        var item = rq.item(i);
        var entry = {
            rqIndex: i,
            composition: compSummary(item.comp),
            status: summarizeValue(item.status, "status", 0),
            render: item.render,
            startTime: item.timeSpanStart,
            duration: item.timeSpanDuration,
            outputModules: []
        };
        try { entry.elapsedSeconds = item.elapsedSeconds; } catch (e) {}
        for (var m = 1; m <= item.numOutputModules; m++) {
            var om = item.outputModule(m);
            var omEntry = { omIndex: m, name: om.name };
            try { omEntry.file = om.file ? om.file.fsName : null; } catch (e2) {}
            entry.outputModules.push(omEntry);
        }
        try {
            entry.renderSettingsTemplates = item.templates;
            entry.outputModuleTemplates = item.numOutputModules ? item.outputModule(1).templates : [];
        } catch (e3) {}
        items.push(entry);
    }
    return { status: "success", rendering: rq.rendering, numItems: rq.numItems, items: items,
        note: "Change items with set-attributes / call-method (target renderQueueItem or outputModule), e.g. applyTemplate or file." };
}

// ---------------------------------------------------------------------------
// Frames for previews and tracking
// ---------------------------------------------------------------------------

// Render frames to PNG files. Optionally show only some layers while rendering.
function renderFrames(args) {
    var comp = resolveComp(args);
    if (!(args.frames instanceof Array) || args.frames.length === 0) {
        throw new Error("frames is required.");
    }
    // Render at least maxWidth wide (the server then resizes exactly), or at an explicit downsample.
    var factor = hasValue(args.downsample) ? Math.max(1, Math.min(8, Math.round(Number(args.downsample))))
        : (hasValue(args.maxWidth) ? Math.max(1, Math.min(8, Math.floor(comp.width / Number(args.maxWidth)))) : 1);
    var isolate = (args.isolateLayers instanceof Array && args.isolateLayers.length > 0) ? args.isolateLayers : null;
    var hidden = [];
    var previousFactor = comp.resolutionFactor;
    var rendered = [];
    if (isolate) {
        app.beginUndoGroup("MCP: isolate layers for preview");
    }
    try {
        if (isolate) {
            var keep = {};
            for (var k = 0; k < isolate.length; k++) {
                var ref = isolate[k];
                keep[resolveLayer(comp, typeof ref === "number" ? { layerId: ref } : { layerName: ref }, true).index] = true;
            }
            for (var i = 1; i <= comp.numLayers; i++) {
                var layer = comp.layer(i);
                if (!keep[i] && layer.enabled && !(layer instanceof CameraLayer) && !(layer instanceof LightLayer)) {
                    layer.enabled = false;
                    hidden.push(layer);
                }
            }
        }
        if (factor > 1) {
            comp.resolutionFactor = [factor, factor];
        }
        for (var f = 0; f < args.frames.length; f++) {
            var frame = args.frames[f];
            var time = hasValue(frame.time) ? Number(frame.time) : comp.time;
            var outFile = new File(frame.outputPath);
            if (outFile.exists) {
                outFile.remove();
            }
            comp.saveFrameToPng(time, outFile);
            if (!waitForPngFile(frame.outputPath, 30000)) {
                throw new Error("After Effects did not finish rendering the frame at " + time + "s.");
            }
            rendered.push({ time: time, outputPath: outFile.fsName });
        }
    } finally {
        comp.resolutionFactor = previousFactor;
        for (var h = 0; h < hidden.length; h++) {
            hidden[h].enabled = true;
        }
        if (isolate) {
            app.endUndoGroup();
        }
    }
    return {
        status: "success",
        composition: compSummary(comp),
        compWidth: comp.width,
        compHeight: comp.height,
        frameRate: comp.frameRate,
        downsample: factor,
        frames: rendered
    };
}

// ---------------------------------------------------------------------------
// Composition settings
// ---------------------------------------------------------------------------

function pickRenderer(comp, wanted) {
    var available = comp.renderers;
    var aliases = {
        classic: ["ADBE Advanced 3d"],
        "classic3d": ["ADBE Advanced 3d"],
        advanced: ["ADBE Calder"],
        "advanced3d": ["ADBE Calder"],
        cinema4d: ["ADBE Ernst"],
        c4d: ["ADBE Ernst"]
    };
    var key = String(wanted).toLowerCase().replace(/[\s_-]/g, "");
    var candidates = aliases[key] || [String(wanted)];
    for (var c = 0; c < candidates.length; c++) {
        for (var i = 0; i < available.length; i++) {
            if (available[i] === candidates[c]) {
                return available[i];
            }
        }
    }
    throw new Error("Renderer '" + wanted + "' is not available. Available: " + available.join(", ") +
        " (classic = ADBE Advanced 3d, advanced = ADBE Calder, cinema4d = ADBE Ernst).");
}

function setCompSettings(args) {
    var comp = resolveComp(args);
    var before = { width: comp.width, height: comp.height };
    var changed = [];
    var simple = ["name", "pixelAspect", "frameRate", "duration", "displayStartTime", "workAreaStart", "workAreaDuration",
        "motionBlur", "shutterAngle", "shutterPhase", "motionBlurSamplesPerFrame", "motionBlurAdaptiveSampleLimit",
        "frameBlending", "draft3d", "preserveNestedFrameRate", "preserveNestedResolution", "dropFrame", "hideShyLayers"];
    for (var i = 0; i < simple.length; i++) {
        var key = simple[i];
        if (args[key] !== undefined && args[key] !== null) {
            comp[key] = args[key];
            changed.push(key);
        }
    }
    if (args.bgColor instanceof Array) {
        comp.bgColor = [args.bgColor[0], args.bgColor[1], args.bgColor[2]];
        changed.push("bgColor");
    }
    if (args.resolutionFactor) {
        comp.resolutionFactor = args.resolutionFactor instanceof Array ? args.resolutionFactor : [args.resolutionFactor, args.resolutionFactor];
        changed.push("resolutionFactor");
    }
    if (hasValue(args.renderer)) {
        comp.renderer = pickRenderer(comp, args.renderer);
        changed.push("renderer");
    }
    if (hasValue(args.width) || hasValue(args.height)) {
        var newWidth = hasValue(args.width) ? Math.round(Number(args.width)) : comp.width;
        var newHeight = hasValue(args.height) ? Math.round(Number(args.height)) : comp.height;
        comp.width = newWidth;
        comp.height = newHeight;
        changed.push("size");
        // Like the anchor grid in Composition Settings: keep content centred unless told otherwise.
        if (args.anchor !== "topLeft") {
            var dx = (newWidth - before.width) / 2;
            var dy = (newHeight - before.height) / 2;
            if (dx !== 0 || dy !== 0) {
                for (var l = 1; l <= comp.numLayers; l++) {
                    var layer = comp.layer(l);
                    if (layer.parent) {
                        continue;
                    }
                    var position = layer.property("ADBE Transform Group").property("ADBE Position");
                    try {
                        if (position.dimensionsSeparated) {
                            var px = layer.property("ADBE Transform Group").property("ADBE Position_0");
                            var py = layer.property("ADBE Transform Group").property("ADBE Position_1");
                            shiftProperty(px, dx);
                            shiftProperty(py, dy);
                        } else {
                            shiftProperty(position, [dx, dy]);
                        }
                    } catch (e) {}
                }
            }
        }
    }
    return {
        status: "success",
        changed: changed,
        composition: {
            id: comp.id, name: comp.name, width: comp.width, height: comp.height, pixelAspect: comp.pixelAspect,
            frameRate: comp.frameRate, duration: comp.duration, bgColor: comp.bgColor, renderer: comp.renderer,
            renderers: comp.renderers, motionBlur: comp.motionBlur, shutterAngle: comp.shutterAngle
        }
    };
}

// Add a delta to a property's value and to every keyframe.
function shiftProperty(prop, delta) {
    function add(value) {
        if (value instanceof Array) {
            var out = [];
            for (var i = 0; i < value.length; i++) {
                out.push(value[i] + (delta instanceof Array ? (delta[i] || 0) : delta));
            }
            return out;
        }
        return value + delta;
    }
    if (prop.numKeys > 0) {
        for (var k = 1; k <= prop.numKeys; k++) {
            prop.setValueAtKey(k, add(prop.keyValue(k)));
        }
    } else {
        prop.setValue(add(prop.value));
    }
}

// ---------------------------------------------------------------------------
// 3D: renderer, 3D layers, camera (with depth of field and moves), lights, shadows
// ---------------------------------------------------------------------------

function setFirstProperty(group, candidates, value, warnings, label) {
    for (var i = 0; i < candidates.length; i++) {
        var prop = null;
        try {
            prop = group.property(candidates[i]);
        } catch (e) {}
        if (prop) {
            prop.setValue(value);
            return prop;
        }
    }
    warnings.push("Could not set " + (label || candidates[0]) + " on '" + group.name + "'.");
    return null;
}

function layerRefsToLayers(comp, refs) {
    var layers = [];
    if (refs === "all") {
        for (var i = 1; i <= comp.numLayers; i++) {
            var candidate = comp.layer(i);
            if (!(candidate instanceof CameraLayer) && !(candidate instanceof LightLayer) && candidate.hasVideo) {
                layers.push(candidate);
            }
        }
        return layers;
    }
    for (var r = 0; r < refs.length; r++) {
        layers.push(resolveLayer(comp, typeof refs[r] === "number" ? { layerId: refs[r] } : { layerName: refs[r] }, true));
    }
    return layers;
}

function easeAllKeys(prop) {
    for (var k = 1; k <= prop.numKeys; k++) {
        applyKeyframeGraphOptions(prop, k, { easyEase: true });
    }
}

function setup3d(args) {
    var comp = resolveComp(args);
    var warnings = [];
    var result = { status: "success", composition: compSummary(comp) };
    var i;

    if (hasValue(args.renderer)) {
        comp.renderer = pickRenderer(comp, args.renderer);
        result.renderer = comp.renderer;
    }
    if (args.make3d) {
        var layers = layerRefsToLayers(comp, args.make3d);
        for (i = 0; i < layers.length; i++) {
            layers[i].threeDLayer = true;
        }
        result.made3d = layers.length;
    }
    if (args.castShadows) {
        var casters = layerRefsToLayers(comp, args.castShadows);
        for (i = 0; i < casters.length; i++) {
            casters[i].threeDLayer = true;
            var material = casters[i].property("ADBE Material Options Group");
            setFirstProperty(material, ["ADBE Casts Shadows", "Casts Shadows"], 1, warnings, "Casts Shadows");
        }
        result.shadowCasters = casters.length;
    }

    var camera = null;
    if (args.camera) {
        var spec = args.camera;
        var focal = hasValue(spec.focalLength) ? Number(spec.focalLength) : 50;
        var zoom = hasValue(spec.zoom) ? Number(spec.zoom) : comp.width * focal / 36;
        camera = comp.layers.addCamera(spec.name || "Camera", [comp.width / 2, comp.height / 2]);
        var transform = camera.property("ADBE Transform Group");
        var options = camera.property("ADBE Camera Options Group");
        setFirstProperty(options, ["ADBE Camera Zoom", "Zoom"], zoom, warnings, "Zoom");
        var poi = (spec.pointOfInterest instanceof Array) ? spec.pointOfInterest : [comp.width / 2, comp.height / 2, 0];
        var pos = (spec.position instanceof Array) ? spec.position : [poi[0], poi[1], poi[2] - zoom];
        transform.property("ADBE Position").setValue(pos);
        if (spec.oneNode) {
            camera.autoOrient = AutoOrientType.NO_AUTO_ORIENT;
            if (spec.orientation instanceof Array) {
                transform.property("ADBE Orientation").setValue(spec.orientation);
            }
        } else {
            transform.property("ADBE Anchor Point").setValue(poi);
        }
        if (spec.depthOfField) {
            setFirstProperty(options, ["ADBE Camera Depth of Field", "Depth of Field"], 1, warnings, "Depth of Field");
            if (hasValue(spec.aperture)) {
                setFirstProperty(options, ["ADBE Camera Aperture", "Aperture"], Number(spec.aperture), warnings, "Aperture");
            }
            if (hasValue(spec.blurLevel)) {
                setFirstProperty(options, ["ADBE Camera Blur Level", "Blur Level"], Number(spec.blurLevel), warnings, "Blur Level");
            }
            var focus = null;
            try {
                focus = options.property("ADBE Camera Focus Distance");
            } catch (e) {}
            if (focus && hasValue(spec.focusLayer)) {
                var target = resolveLayer(comp, typeof spec.focusLayer === "number" ? { layerId: spec.focusLayer } : { layerName: spec.focusLayer }, true);
                focus.expression = "var t = thisComp.layer(" + JSON.stringify(target.name) + ");\nlength(toWorld([0,0,0]), t.toWorld(t.anchorPoint));";
            } else if (focus && hasValue(spec.focusDistance)) {
                focus.setValue(Number(spec.focusDistance));
            }
        }
        result.camera = layerSummary(camera);
        result.camera.zoom = zoom;
    }

    if (args.cameraMove) {
        var move = args.cameraMove;
        if (!camera) {
            camera = hasValue(move.cameraLayer)
                ? resolveLayer(comp, typeof move.cameraLayer === "number" ? { layerId: move.cameraLayer } : { layerName: move.cameraLayer }, true)
                : comp.activeCamera;
        }
        if (!camera) {
            throw new Error("No camera: add one with camera or name it in cameraMove.cameraLayer.");
        }
        var start = hasValue(move.startTime) ? Number(move.startTime) : 0;
        var end = start + (hasValue(move.duration) ? Number(move.duration) : comp.duration - start);
        var amount = Number(move.amount || 0);
        var camTransform = camera.property("ADBE Transform Group");
        var camPos = camTransform.property("ADBE Position");
        var camPoi = camTransform.property("ADBE Anchor Point");
        var twoNode = camera.autoOrient === AutoOrientType.CAMERA_OR_POINT_OF_INTEREST;
        var p0 = camPos.valueAtTime(start, false);
        if (move.type === "orbit") {
            var centre = twoNode ? camPoi.valueAtTime(start, false) : [comp.width / 2, comp.height / 2, 0];
            var rig = comp.layers.addNull(comp.duration);
            rig.name = "Camera Rig";
            rig.threeDLayer = true;
            rig.property("ADBE Transform Group").property("ADBE Position").setValue(centre);
            camera.parent = rig;
            var rotY = rig.property("ADBE Transform Group").property("ADBE Rotate Y");
            rotY.setValueAtTime(start, 0);
            rotY.setValueAtTime(end, amount || 360);
            if (move.ease !== false) { easeAllKeys(rotY); }
            result.rig = layerSummary(rig);
        } else {
            var axis = { dolly: 2, pushIn: 2, truck: 0, pedestal: 1 }[move.type];
            if (axis === undefined) {
                throw new Error("cameraMove.type must be orbit, dolly, pushIn, truck or pedestal.");
            }
            var p1 = [p0[0], p0[1], p0[2]];
            p1[axis] += amount;
            camPos.setValueAtTime(start, p0);
            camPos.setValueAtTime(end, p1);
            if (move.ease !== false) { easeAllKeys(camPos); }
            if (twoNode && axis !== 2) {
                var q0 = camPoi.valueAtTime(start, false);
                var q1 = [q0[0], q0[1], q0[2]];
                q1[axis] += amount;
                camPoi.setValueAtTime(start, q0);
                camPoi.setValueAtTime(end, q1);
                if (move.ease !== false) { easeAllKeys(camPoi); }
            }
        }
        result.cameraMove = move.type;
    }

    if (args.lights instanceof Array) {
        result.lights = [];
        for (i = 0; i < args.lights.length; i++) {
            var lightSpec = args.lights[i] || {};
            var light = comp.layers.addLight(lightSpec.name || "Light " + (i + 1), [comp.width / 2, comp.height / 2]);
            var typeName = String(lightSpec.type || "SPOT").toUpperCase();
            if (LightType[typeName] !== undefined) {
                light.lightType = LightType[typeName];
            }
            var lightTransform = light.property("ADBE Transform Group");
            if (lightSpec.position instanceof Array) {
                lightTransform.property("ADBE Position").setValue(lightSpec.position);
            }
            if (lightSpec.pointOfInterest instanceof Array) {
                try { lightTransform.property("ADBE Anchor Point").setValue(lightSpec.pointOfInterest); } catch (e2) {}
            }
            var lightOptions = light.property("ADBE Light Options Group");
            if (hasValue(lightSpec.intensity)) { setFirstProperty(lightOptions, ["ADBE Light Intensity", "Intensity"], Number(lightSpec.intensity), warnings, "Intensity"); }
            if (lightSpec.color instanceof Array) { setFirstProperty(lightOptions, ["ADBE Light Color", "Color"], [lightSpec.color[0], lightSpec.color[1], lightSpec.color[2], 1], warnings, "Color"); }
            if (hasValue(lightSpec.coneAngle)) { setFirstProperty(lightOptions, ["ADBE Light Cone Angle", "Cone Angle"], Number(lightSpec.coneAngle), warnings, "Cone Angle"); }
            if (hasValue(lightSpec.coneFeather)) { setFirstProperty(lightOptions, ["ADBE Light Cone Feather 2", "Cone Feather"], Number(lightSpec.coneFeather), warnings, "Cone Feather"); }
            if (lightSpec.castsShadows) {
                setFirstProperty(lightOptions, ["ADBE Light Casts Shadows", "Casts Shadows"], 1, warnings, "Casts Shadows");
                if (hasValue(lightSpec.shadowDarkness)) { setFirstProperty(lightOptions, ["ADBE Light Shadow Darkness", "Shadow Darkness"], Number(lightSpec.shadowDarkness), warnings, "Shadow Darkness"); }
                if (hasValue(lightSpec.shadowDiffusion)) { setFirstProperty(lightOptions, ["ADBE Light Shadow Diffusion", "Shadow Diffusion"], Number(lightSpec.shadowDiffusion), warnings, "Shadow Diffusion"); }
            }
            result.lights.push(layerSummary(light));
        }
    }
    if (warnings.length) {
        result.warnings = warnings;
    }
    return result;
}

// ---------------------------------------------------------------------------
// Drawing (shape layers) and rotoscoping (masks)
// ---------------------------------------------------------------------------

// Bezier vertices and tangents through points; smooth uses Catmull-Rom tangents.
function bezierFromPoints(points, smooth, closed) {
    var n = points.length;
    var inT = [];
    var outT = [];
    for (var i = 0; i < n; i++) {
        if (!smooth || n < 3) {
            inT.push([0, 0]);
            outT.push([0, 0]);
            continue;
        }
        var prev = points[i > 0 ? i - 1 : (closed ? n - 1 : 0)];
        var next = points[i < n - 1 ? i + 1 : (closed ? 0 : n - 1)];
        var tx = (next[0] - prev[0]) / 6;
        var ty = (next[1] - prev[1]) / 6;
        if (!closed && (i === 0 || i === n - 1)) {
            tx = 0;
            ty = 0;
        }
        inT.push([-tx, -ty]);
        outT.push([tx, ty]);
    }
    return { vertices: points, inTangents: inT, outTangents: outT, closed: closed };
}

function makeShape(spec) {
    var shape = new Shape();
    shape.vertices = spec.vertices;
    shape.inTangents = spec.inTangents;
    shape.outTangents = spec.outTangents;
    shape.closed = spec.closed;
    return shape;
}

var LINE_CAPS = { butt: 1, round: 2, projecting: 3, square: 3 };
var LINE_JOINS = { miter: 1, round: 2, bevel: 3 };

function addShapeItem(contents, spec, warnings) {
    var group = contents.addProperty("ADBE Vector Group");
    if (hasValue(spec.name)) {
        group.name = String(spec.name);
    }
    var items = group.property("ADBE Vectors Group");
    var type = spec.type || "path";
    var shapeProp;
    if (type === "rect") {
        shapeProp = items.addProperty("ADBE Vector Shape - Rect");
        shapeProp.property("ADBE Vector Rect Size").setValue(spec.size || [200, 200]);
        shapeProp.property("ADBE Vector Rect Position").setValue(spec.center || [0, 0]);
        if (hasValue(spec.roundness)) { shapeProp.property("ADBE Vector Rect Roundness").setValue(Number(spec.roundness)); }
    } else if (type === "ellipse") {
        shapeProp = items.addProperty("ADBE Vector Shape - Ellipse");
        shapeProp.property("ADBE Vector Ellipse Size").setValue(spec.size || [200, 200]);
        shapeProp.property("ADBE Vector Ellipse Position").setValue(spec.center || [0, 0]);
    } else if (type === "star" || type === "polygon") {
        shapeProp = items.addProperty("ADBE Vector Shape - Star");
        shapeProp.property("ADBE Vector Star Type").setValue(type === "star" ? 1 : 2);
        shapeProp.property("ADBE Vector Star Points").setValue(hasValue(spec.points) ? Number(spec.points) : 5);
        shapeProp.property("ADBE Vector Star Position").setValue(spec.center || [0, 0]);
        shapeProp.property("ADBE Vector Star Outer Radius").setValue(hasValue(spec.radius) ? Number(spec.radius) : 100);
        if (type === "star") {
            shapeProp.property("ADBE Vector Star Inner Radius").setValue(hasValue(spec.innerRadius) ? Number(spec.innerRadius) : (hasValue(spec.radius) ? Number(spec.radius) / 2 : 50));
        }
        if (hasValue(spec.rotation)) { shapeProp.property("ADBE Vector Star Rotation").setValue(Number(spec.rotation)); }
    } else if (type === "path" || type === "line") {
        if (!(spec.points instanceof Array) || spec.points.length < 2) {
            throw new Error("A path needs points: [[x,y], [x,y], ...].");
        }
        shapeProp = items.addProperty("ADBE Vector Shape - Group");
        var closed = type === "line" ? false : spec.closed !== false;
        shapeProp.property("ADBE Vector Shape").setValue(makeShape(bezierFromPoints(spec.points, !!spec.smooth, closed)));
    } else {
        throw new Error("Shape type must be path, line, rect, ellipse, star or polygon.");
    }
    var strokeColor = spec.stroke;
    var fillColor = spec.fill;
    if (strokeColor === undefined && fillColor === undefined) {
        fillColor = type === "line" ? null : [1, 1, 1];
        strokeColor = type === "line" ? [1, 1, 1] : null;
    }
    if (strokeColor) {
        var stroke = items.addProperty("ADBE Vector Graphic - Stroke");
        stroke.property("ADBE Vector Stroke Color").setValue([strokeColor[0], strokeColor[1], strokeColor[2], 1]);
        stroke.property("ADBE Vector Stroke Width").setValue(hasValue(spec.strokeWidth) ? Number(spec.strokeWidth) : 6);
        if (hasValue(spec.strokeOpacity)) { stroke.property("ADBE Vector Stroke Opacity").setValue(Number(spec.strokeOpacity)); }
        try {
            if (spec.lineCap) { stroke.property("ADBE Vector Stroke Line Cap").setValue(LINE_CAPS[spec.lineCap] || 2); }
            if (spec.lineJoin) { stroke.property("ADBE Vector Stroke Line Join").setValue(LINE_JOINS[spec.lineJoin] || 2); }
        } catch (e) {
            warnings.push("Line cap/join not set: " + e.toString());
        }
    }
    if (fillColor) {
        var fill = items.addProperty("ADBE Vector Graphic - Fill");
        fill.property("ADBE Vector Fill Color").setValue([fillColor[0], fillColor[1], fillColor[2], 1]);
        if (hasValue(spec.fillOpacity)) { fill.property("ADBE Vector Fill Opacity").setValue(Number(spec.fillOpacity)); }
    }
    return group;
}

function addWriteOn(contents, spec) {
    var trim = contents.addProperty("ADBE Vector Filter - Trim");
    var endProp = trim.property("ADBE Vector Trim End");
    var start = hasValue(spec.startTime) ? Number(spec.startTime) : 0;
    var duration = hasValue(spec.duration) ? Number(spec.duration) : 1;
    endProp.setValueAtTime(start, 0);
    endProp.setValueAtTime(start + duration, 100);
    if (spec.ease !== false) {
        easeAllKeys(endProp);
    }
    return trim;
}

function drawShapes(args) {
    var comp = resolveComp(args);
    var warnings = [];
    var layer = resolveLayer(comp, args, false);
    var created = false;
    if (!layer) {
        layer = comp.layers.addShape();
        layer.name = hasValue(args.name) ? String(args.name) : "Drawing";
        // Layer space = comp space, so coordinates match the preview image.
        layer.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([0, 0]);
        layer.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0]);
        created = true;
    } else if (!(layer instanceof ShapeLayer)) {
        throw new Error("'" + layer.name + "' is not a shape layer; leave out the layer to create one.");
    }
    if (hasValue(args.startTime)) {
        layer.startTime = Number(args.startTime);
    }
    var contents = layer.property("ADBE Root Vectors Group");
    var groups = [];
    var shapes = args.shapes || [];
    for (var i = 0; i < shapes.length; i++) {
        var group = addShapeItem(contents, shapes[i] || {}, warnings);
        groups.push({ name: group.name, path: propertyPathOf(group) });
    }
    if (args.writeOn) {
        addWriteOn(contents, args.writeOn === true ? {} : args.writeOn);
    }
    return { status: "success", layer: layerSummary(layer), created: created, groups: groups, warnings: warnings.length ? warnings : undefined };
}

// Convert composition coordinates to a layer's own space at a time.
function compToLayerPoints(layer, points, time) {
    var transform = layer.property("ADBE Transform Group");
    var simple = !layer.parent && !layer.threeDLayer;
    var out = [];
    var i;
    if (simple) {
        var pos = transform.property("ADBE Position").valueAtTime(time, false);
        var anchor = transform.property("ADBE Anchor Point").valueAtTime(time, false);
        var scale = transform.property("ADBE Scale").valueAtTime(time, false);
        var rot = transform.property("ADBE Rotate Z").valueAtTime(time, false) * Math.PI / 180;
        var cos = Math.cos(-rot);
        var sin = Math.sin(-rot);
        for (i = 0; i < points.length; i++) {
            var dx = points[i][0] - pos[0];
            var dy = points[i][1] - pos[1];
            var rx = dx * cos - dy * sin;
            var ry = dx * sin + dy * cos;
            out.push([rx / (scale[0] / 100) + anchor[0], ry / (scale[1] / 100) + anchor[1]]);
        }
        return out;
    }
    // Parented or 3D layers: let After Effects do the maths with fromComp().
    var helper = layer.property("ADBE Effect Parade").addProperty("ADBE Point Control");
    var point = helper.property(1);
    try {
        for (i = 0; i < points.length; i++) {
            point.expression = "fromComp([" + points[i][0] + "," + points[i][1] + "])";
            var v = point.valueAtTime(time, false);
            out.push([v[0], v[1]]);
        }
    } finally {
        helper.remove();
    }
    return out;
}

var MASK_MODES = { add: "ADD", subtract: "SUBTRACT", intersect: "INTERSECT", lighten: "LIGHTEN", darken: "DARKEN", difference: "DIFFERENCE", none: "NONE" };

function findOrAddMask(layer, args) {
    var masks = layer.property("ADBE Mask Parade");
    if (hasValue(args.maskIndex)) {
        return masks.property(Number(args.maskIndex));
    }
    if (hasValue(args.maskName)) {
        for (var i = 1; i <= masks.numProperties; i++) {
            if (masks.property(i).name === args.maskName) {
                return masks.property(i);
            }
        }
    }
    var mask = masks.addProperty("ADBE Mask Atom");
    if (hasValue(args.maskName)) {
        mask.name = String(args.maskName);
    }
    return mask;
}

function rotoMask(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, true);
    var mask = findOrAddMask(layer, args);
    var pathProp = mask.property("ADBE Mask Shape");
    var keys = args.keyframes || [];
    if (keys.length === 0) {
        throw new Error("keyframes is required: [{ time, points: [[x,y], ...] }].");
    }
    var inLayerSpace = args.space === "layer";
    var times = [];
    var values = [];
    for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        var t = hasValue(key.time) ? Number(key.time) : comp.time;
        var pts = inLayerSpace ? key.points : compToLayerPoints(layer, key.points, t);
        var bez = bezierFromPoints(pts, key.smooth !== undefined ? !!key.smooth : args.smooth !== false, true);
        times.push(t);
        values.push(makeShape(bez));
    }
    if (args.replaceKeyframes !== false) {
        for (var r = pathProp.numKeys; r >= 1; r--) {
            pathProp.removeKey(r);
        }
    }
    if (times.length === 1 && !args.keyframeSingle) {
        pathProp.setValue(values[0]);
    } else {
        pathProp.setValuesAtTimes(times, values);
    }
    if (hasValue(args.mode) && MASK_MODES[args.mode]) {
        mask.maskMode = MaskMode[MASK_MODES[args.mode]];
    }
    if (args.inverted !== undefined) { mask.inverted = !!args.inverted; }
    if (hasValue(args.feather)) {
        var feather = args.feather instanceof Array ? args.feather : [args.feather, args.feather];
        mask.property("ADBE Mask Feather").setValue(feather);
    }
    if (hasValue(args.expansion)) { mask.property("ADBE Mask Offset").setValue(Number(args.expansion)); }
    if (hasValue(args.opacity)) { mask.property("ADBE Mask Opacity").setValue(Number(args.opacity)); }
    return {
        status: "success",
        layer: layerSummary(layer),
        mask: { name: mask.name, index: mask.propertyIndex, path: propertyPathOf(pathProp) },
        keyframes: pathProp.numKeys
    };
}

// ---------------------------------------------------------------------------
// Applying tracking data
// ---------------------------------------------------------------------------

function trackTimesAndPoints(track) {
    var times = [];
    var points = [];
    for (var i = 0; i < track.samples.length; i++) {
        times.push(Number(track.samples[i][0]));
        points.push([Number(track.samples[i][1]), Number(track.samples[i][2])]);
    }
    return { times: times, points: points };
}

function linearKeys(prop) {
    for (var k = 1; k <= prop.numKeys; k++) {
        prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
    }
}

function applyTrack(args) {
    var comp = resolveComp(args);
    var tracks = args.tracks || [];
    if (tracks.length === 0) {
        throw new Error("tracks is required.");
    }
    var mode = args.mode || "null";
    var result = { status: "success", mode: mode, composition: compSummary(comp), layers: [] };
    var i;
    var data;

    if (mode === "null") {
        for (i = 0; i < tracks.length; i++) {
            data = trackTimesAndPoints(tracks[i]);
            var nul = comp.layers.addNull(comp.duration);
            nul.name = tracks[i].name || ("Track Point " + (i + 1));
            var position = nul.property("ADBE Transform Group").property("ADBE Position");
            position.setValuesAtTimes(data.times, data.points);
            linearKeys(position);
            result.layers.push(layerSummary(nul));
        }
        return result;
    }

    if (mode === "transform") {
        // Two points: position from the first, rotation and scale from the pair.
        if (tracks.length < 2) {
            throw new Error("transform mode needs two tracks.");
        }
        var a = trackTimesAndPoints(tracks[0]);
        var b = trackTimesAndPoints(tracks[1]);
        var rig = comp.layers.addNull(comp.duration);
        rig.name = args.name || "Track Transform";
        var t = rig.property("ADBE Transform Group");
        var baseAngle = Math.atan2(b.points[0][1] - a.points[0][1], b.points[0][0] - a.points[0][0]);
        var baseDist = Math.sqrt(Math.pow(b.points[0][0] - a.points[0][0], 2) + Math.pow(b.points[0][1] - a.points[0][1], 2));
        var rotations = [];
        var scales = [];
        for (i = 0; i < a.times.length; i++) {
            var angle = Math.atan2(b.points[i][1] - a.points[i][1], b.points[i][0] - a.points[i][0]);
            var dist = Math.sqrt(Math.pow(b.points[i][0] - a.points[i][0], 2) + Math.pow(b.points[i][1] - a.points[i][1], 2));
            rotations.push((angle - baseAngle) * 180 / Math.PI);
            var s = baseDist > 0 ? dist / baseDist * 100 : 100;
            scales.push([s, s]);
        }
        t.property("ADBE Position").setValuesAtTimes(a.times, a.points);
        t.property("ADBE Rotate Z").setValuesAtTimes(a.times, rotations);
        t.property("ADBE Scale").setValuesAtTimes(a.times, scales);
        linearKeys(t.property("ADBE Position"));
        result.layers.push(layerSummary(rig));
        result.note = "Parent layers to '" + rig.name + "' to follow the tracked position, rotation and scale.";
        return result;
    }

    var layer = resolveLayer(comp, args, true);
    if (mode === "property") {
        var target = resolvePropertyFromPath(layer, normalizePathTokens(args.path || ["ADBE Transform Group", "ADBE Position"]));
        data = trackTimesAndPoints(tracks[0]);
        var values = [];
        var base = args.relative ? target.valueAtTime(data.times[0], false) : null;
        for (i = 0; i < data.points.length; i++) {
            var p = data.points[i];
            if (base) {
                var v = [];
                for (var d = 0; d < base.length; d++) {
                    v.push(base[d] + (d < 2 ? p[d] - data.points[0][d] : 0));
                }
                values.push(v);
            } else {
                values.push(target.value instanceof Array && target.value.length === 3 ? [p[0], p[1], target.value[2]] : p);
            }
        }
        target.setValuesAtTimes(data.times, values);
        linearKeys(target);
        result.layers.push(layerSummary(layer));
        return result;
    }

    if (mode === "mask") {
        // Move a mask with the track: its shape at the first time, offset by the tracked movement.
        var mask = findOrAddMask(layer, { maskIndex: hasValue(args.maskIndex) ? args.maskIndex : 1, maskName: args.maskName });
        var shapeProp = mask.property("ADBE Mask Shape");
        data = trackTimesAndPoints(tracks[0]);
        var startShape = shapeProp.valueAtTime(data.times[0], false);
        var startInLayer = compToLayerPoints(layer, [data.points[0]], data.times[0])[0];
        var shapes = [];
        var tracked = [];
        for (i = 0; i < data.times.length; i++) {
            tracked.push(compToLayerPoints(layer, [data.points[i]], data.times[i])[0]);
        }
        for (i = 0; i < data.times.length; i++) {
            var dx = tracked[i][0] - startInLayer[0];
            var dy = tracked[i][1] - startInLayer[1];
            var moved = [];
            for (var vtx = 0; vtx < startShape.vertices.length; vtx++) {
                moved.push([startShape.vertices[vtx][0] + dx, startShape.vertices[vtx][1] + dy]);
            }
            shapes.push(makeShape({ vertices: moved, inTangents: startShape.inTangents, outTangents: startShape.outTangents, closed: startShape.closed }));
        }
        shapeProp.setValuesAtTimes(data.times, shapes);
        result.layers.push(layerSummary(layer));
        result.mask = mask.name;
        return result;
    }

    if (mode === "cornerPin") {
        if (tracks.length < 4) {
            throw new Error("cornerPin needs four tracks: upper left, upper right, lower left, lower right.");
        }
        var pin = layer.property("ADBE Effect Parade").addProperty("ADBE Corner Pin");
        for (var c = 0; c < 4; c++) {
            data = trackTimesAndPoints(tracks[c]);
            var layerPoints = [];
            for (i = 0; i < data.times.length; i++) {
                layerPoints.push(compToLayerPoints(layer, [data.points[i]], data.times[i])[0]);
            }
            var corner = pin.property(c + 1);
            corner.setValuesAtTimes(data.times, layerPoints);
            linearKeys(corner);
        }
        result.layers.push(layerSummary(layer));
        result.effect = pin.name;
        return result;
    }
    throw new Error("mode must be null, transform, property, mask or cornerPin.");
}

// ---------------------------------------------------------------------------
// Expressions: try one out without keeping it
// ---------------------------------------------------------------------------

function testExpression(args) {
    var target = resolveTargetProperty(args);
    var prop = target.property;
    if (!prop.canSetExpression) {
        throw new Error("'" + prop.name + "' does not support expressions.");
    }
    var oldExpression = prop.expression;
    var oldEnabled = prop.expressionEnabled;
    var times = (args.times instanceof Array && args.times.length) ? args.times : [target.comp.time];
    var samples = [];
    var error = "";
    try {
        prop.expression = String(args.expression);
        for (var i = 0; i < times.length && i < 200; i++) {
            var v = prop.valueAtTime(Number(times[i]), false);
            samples.push({ time: Number(times[i]), value: serializeAeValue(v, prop.propertyValueType) });
        }
        error = prop.expressionError || "";
    } finally {
        if (!args.keep) {
            prop.expression = oldExpression;
            try { prop.expressionEnabled = oldEnabled; } catch (e) {}
        }
    }
    return {
        status: error ? "error" : "success",
        property: { name: prop.name, path: propertyPathOf(prop) },
        kept: !!args.keep,
        expressionError: error || undefined,
        message: error ? "Expression error: " + error : undefined,
        samples: samples
    };
}

// ---------------------------------------------------------------------------
// Media: source files of layers and items, timed markers and captions
// ---------------------------------------------------------------------------

// The file behind a footage layer or project item, plus the timing needed to map source time to comp time.
function getMediaSource(args) {
    var item = null;
    var layer = null;
    var comp = null;
    if (hasValue(args.itemId) || hasValue(args.itemName) || hasValue(args.itemIndex)) {
        item = resolveProjectItem(args);
    } else {
        comp = resolveComp(args);
        layer = resolveLayer(comp, args, true);
        item = layer.source;
        if (!item) {
            throw new Error("Layer '" + layer.name + "' has no source footage.");
        }
    }
    if (item instanceof CompItem) {
        throw new Error("'" + item.name + "' is a composition; give the footage layer or item inside it.");
    }
    if (!(item instanceof FootageItem) || !item.file) {
        throw new Error("'" + item.name + "' is not file footage.");
    }
    var info = {
        status: "success",
        filePath: item.file.fsName,
        item: { id: item.id, name: item.name, duration: item.duration, hasAudio: item.hasAudio, hasVideo: item.hasVideo }
    };
    if (layer) {
        info.comp = { id: comp.id, name: comp.name, width: comp.width, height: comp.height, frameRate: comp.frameRate, duration: comp.duration };
        info.layer = { id: layer.id, index: layer.index, name: layer.name, startTime: layer.startTime, stretch: layer.stretch, inPoint: layer.inPoint, outPoint: layer.outPoint };
    }
    return info;
}

// Maps a time in the layer's source to comp time (layer start time and time stretch).
function sourceToCompTime(layer, t) {
    if (!layer) {
        return t;
    }
    return layer.startTime + t * layer.stretch / 100;
}

// Markers at source times (when a layer is given and timeBase is "source") or comp times.
function addTimedMarkers(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, false);
    var onLayer = args.on !== "comp" && layer;
    if (args.on === "layer" && !layer) {
        throw new Error("Layer markers need layerId, layerName or layerIndex.");
    }
    var mapTimes = args.timeBase !== "comp";
    var markerProp = onLayer ? layer.property("ADBE Marker") : comp.markerProperty;
    var list = args.markers || [];
    var removed = 0;
    if (args.replaceTag) {
        for (var k = markerProp.numKeys; k >= 1; k--) {
            var existing = markerProp.keyValue(k);
            if (existing.comment.indexOf(args.replaceTag) === 0) {
                markerProp.removeKey(k);
                removed++;
            }
        }
    }
    var added = 0;
    var skipped = 0;
    for (var i = 0; i < list.length; i++) {
        var spec = list[i];
        var t = mapTimes ? sourceToCompTime(layer, Number(spec.time)) : Number(spec.time);
        if (t < 0 || t > comp.duration) {
            skipped++;
            continue;
        }
        var comment = spec.comment || "";
        if (args.replaceTag) {
            comment = args.replaceTag + (comment ? " " + comment : "");
        }
        var mv = new MarkerValue(comment);
        if (hasValue(spec.duration)) {
            mv.duration = Number(spec.duration) * (mapTimes && layer ? layer.stretch / 100 : 1);
        }
        if (hasValue(spec.label)) {
            mv.label = Number(spec.label);
        } else if (hasValue(args.label)) {
            mv.label = Number(args.label);
        }
        markerProp.setValueAtTime(t, mv);
        added++;
    }
    return {
        status: "success",
        on: onLayer ? "layer" : "comp",
        layer: layer ? layerSummary(layer) : null,
        added: added,
        skippedOutsideComp: skipped,
        removed: removed
    };
}

// One text layer whose Source Text changes with each cue (hold keyframes), anchored at the bottom centre.
function addCaptions(args) {
    var comp = resolveComp(args);
    var sourceLayer = resolveLayer(comp, args, false);
    var cues = args.cues || [];
    if (cues.length === 0) {
        throw new Error("No cues to add.");
    }
    var style = args.style || {};
    var warnings = [];
    var mapTimes = args.timeBase !== "comp";
    var times = [];
    var i;
    for (i = 0; i < cues.length; i++) {
        var start = mapTimes ? sourceToCompTime(sourceLayer, Number(cues[i].start)) : Number(cues[i].start);
        var end = mapTimes ? sourceToCompTime(sourceLayer, Number(cues[i].end)) : Number(cues[i].end);
        times.push({ start: start, end: end, text: String(cues[i].text) });
    }

    var layer = comp.layers.addText(times[0].text);
    layer.name = args.name || "Captions";
    if (sourceLayer) {
        layer.moveBefore(sourceLayer);
    }
    var textProp = layer.property("ADBE Text Properties").property("ADBE Text Document");
    var doc = textProp.value;
    var fields = {
        fontSize: hasValue(style.fontSize) ? style.fontSize : Math.round(comp.height / 18),
        fillColor: style.fillColor || [1, 1, 1],
        justification: "center"
    };
    if (style.font) { fields.font = style.font; }
    var strokeWidth = hasValue(style.strokeWidth) ? style.strokeWidth : Math.max(2, Math.round(comp.height / 270));
    if (strokeWidth > 0) {
        fields.strokeColor = style.strokeColor || [0, 0, 0];
        fields.strokeWidth = strokeWidth;
        fields.strokeOverFill = false;
    }
    if (hasValue(style.tracking)) { fields.tracking = style.tracking; }
    applyTextDocumentFields(doc, fields, warnings);
    textProp.setValue(doc);

    var keyTimes = [];
    var keyValues = [];
    var blank = "";
    for (i = 0; i < times.length; i++) {
        var d = textProp.value;
        d.text = times[i].text;
        keyTimes.push(times[i].start);
        keyValues.push(d);
        var nextStart = i + 1 < times.length ? times[i + 1].start : null;
        if (nextStart === null || nextStart - times[i].end > 0.001) {
            var gap = textProp.value;
            gap.text = blank;
            keyTimes.push(times[i].end);
            keyValues.push(gap);
        }
    }
    textProp.setValuesAtTimes(keyTimes, keyValues);

    var anchor = layer.property("ADBE Transform Group").property("ADBE Anchor Point");
    anchor.expression = "var r = sourceRectAtTime(time, false);\n[r.left + r.width / 2, r.top + r.height]";
    var position = style.position || [comp.width / 2, comp.height * (1 - (hasValue(style.bottomMargin) ? style.bottomMargin : 0.08))];
    layer.property("ADBE Transform Group").property("ADBE Position").setValue(position);
    layer.inPoint = Math.max(0, times[0].start);
    layer.outPoint = Math.min(comp.duration, times[times.length - 1].end);
    return {
        status: "success",
        layer: layerSummary(layer),
        cues: times.length,
        from: times[0].start,
        to: times[times.length - 1].end,
        warnings: warnings.length ? warnings : undefined
    };
}

// ---------------------------------------------------------------------------
// Build a whole edit in one call
// ---------------------------------------------------------------------------

function editItem(spec, folder) {
    if (hasValue(spec.itemId)) {
        var byId = app.project.itemByID(Number(spec.itemId));
        if (!byId) {
            throw new Error("Project item " + spec.itemId + " not found.");
        }
        return byId;
    }
    if (!spec.file) {
        throw new Error("Each clip needs file or itemId.");
    }
    var file = new File(spec.file);
    if (!file.exists) {
        throw new Error("File not found: " + spec.file);
    }
    var imported = importOneFile(file, {});
    if (!imported.reused && folder) {
        imported.item.parentFolder = folder;
    }
    return imported.item;
}

function isStillItem(item) {
    try {
        return item instanceof FootageItem && item.mainSource.isStill;
    } catch (e) {
        return false;
    }
}

function keyOpacity(layer, times, values) {
    var prop = layer.property("ADBE Transform Group").property("ADBE Opacity");
    for (var i = 0; i < times.length; i++) {
        prop.setValueAtTime(times[i], values[i]);
    }
}

function addFlashSolid(comp, color, name, times, values) {
    var solid = comp.layers.addSolid(color, name, comp.width, comp.height, 1, comp.duration);
    solid.inPoint = Math.max(0, times[0]);
    solid.outPoint = Math.min(comp.duration, times[times.length - 1] + comp.frameDuration);
    keyOpacity(solid, times, values);
    return solid;
}

function buildEdit(args) {
    var clips = args.clips || [];
    if (clips.length === 0) {
        throw new Error("clips is empty.");
    }
    var name = args.compName || "Edit";
    var folder = null;
    if (args.mediaFolder !== false) {
        folder = app.project.items.addFolder(name + " media");
    }
    var items = [];
    var i;
    for (i = 0; i < clips.length; i++) {
        items.push(editItem(clips[i], folder));
    }

    // Placement: each clip follows the previous one; a crossfade overlaps them.
    var first = items[0];
    var fps = hasValue(args.frameRate) ? Number(args.frameRate) : (first.frameRate > 0 ? first.frameRate : 30);
    var width = hasValue(args.width) ? Number(args.width) : (first.width > 0 ? first.width : 1920);
    var height = hasValue(args.height) ? Number(args.height) : (first.height > 0 ? first.height : 1080);
    var plan = [];
    var t = 0;
    for (i = 0; i < clips.length; i++) {
        var c = clips[i];
        var still = isStillItem(items[i]) || !(items[i].duration > 0);
        var speed = hasValue(c.speed) ? Number(c.speed) : 1;
        if (speed <= 0) {
            throw new Error("Clip " + (i + 1) + ": speed must be above 0.");
        }
        var srcIn = hasValue(c["in"]) ? Number(c["in"]) : 0;
        var len;
        if (still) {
            len = hasValue(c.duration) ? Number(c.duration) : 3;
        } else if (hasValue(c.out)) {
            len = (Number(c.out) - srcIn) / speed;
        } else if (hasValue(c.duration)) {
            len = Number(c.duration);
        } else {
            len = (items[i].duration - srcIn) / speed;
        }
        if (len <= 0) {
            throw new Error("Clip " + (i + 1) + " has no length (check in/out).");
        }
        var tr = c.transition || {};
        var trType = tr.type || "cut";
        var trDur = hasValue(tr.duration) ? Number(tr.duration) : (trType === "flash" ? 0.15 : 0.5);
        var overlap = (i > 0 && trType === "crossfade") ? trDur : 0;
        var at = hasValue(c.at) ? Number(c.at) : t - overlap;
        plan.push({ at: at, len: len, srcIn: srcIn, speed: speed, still: still, trType: trType, trDur: trDur });
        t = Math.max(t, at + len);
    }
    var duration = hasValue(args.duration) ? Number(args.duration) : t;

    var comp = app.project.items.addComp(name, width, height, 1, Math.max(duration, 1 / fps), fps);
    if (args.bgColor) {
        comp.bgColor = args.bgColor;
    }
    if (folder) {
        comp.parentFolder = folder.parentFolder;
    }
    var layers = [];
    var hasMusic = !!(args.music && (args.music.file || hasValue(args.music.itemId)));

    for (i = 0; i < clips.length; i++) {
        var spec = clips[i];
        var p = plan[i];
        var item = items[i];
        var layer = comp.layers.add(item);
        if (spec.name) {
            layer.name = spec.name;
        }
        if (p.still) {
            layer.startTime = p.at;
            layer.inPoint = p.at;
            layer.outPoint = p.at + p.len;
        } else {
            layer.stretch = 100 / p.speed;
            layer.startTime = p.at - p.srcIn / p.speed;
            layer.inPoint = p.at;
            layer.outPoint = p.at + p.len;
        }
        if ((hasMusic && spec.muted !== false) || spec.muted === true) {
            try { if (layer.hasAudio) { layer.audioEnabled = false; } } catch (eA) {}
        }

        // Size: fill (cover), fit (contain) or none; then an optional push-in/pull-out.
        var transform = layer.property("ADBE Transform Group");
        var scaleProp = transform.property("ADBE Scale");
        var base = 100;
        var fit = spec.fit || "fill";
        if (fit !== "none" && item.width > 0 && item.height > 0) {
            var iw = item.width * (item.pixelAspect || 1);
            var sx = comp.width / iw;
            var sy = comp.height / item.height;
            base = (fit === "fit" ? Math.min(sx, sy) : Math.max(sx, sy)) * 100;
        }
        if (hasValue(spec.scale)) {
            base = base * Number(spec.scale) / 100;
        }
        scaleProp.setValue([base, base, base]);
        if (spec.position) {
            transform.property("ADBE Position").setValue(spec.position);
        }
        if (spec.zoom) {
            var zFrom = base * (hasValue(spec.zoom.from) ? Number(spec.zoom.from) : 100) / 100;
            var zTo = base * (hasValue(spec.zoom.to) ? Number(spec.zoom.to) : 110) / 100;
            scaleProp.setValueAtTime(p.at, [zFrom, zFrom, zFrom]);
            scaleProp.setValueAtTime(p.at + p.len, [zTo, zTo, zTo]);
            if (spec.zoom.ease) {
                easeAllKeys(scaleProp);
            }
        }

        // Transition into this clip.
        if (i > 0 && p.trType !== "cut") {
            var d = p.trDur;
            var prev = layers[i - 1];
            if (p.trType === "crossfade") {
                keyOpacity(layer, [p.at, p.at + d], [0, 100]);
            } else if (p.trType === "fadeBlack") {
                keyOpacity(prev.layer, [p.at - d / 2, p.at], [100, 0]);
                keyOpacity(layer, [p.at, p.at + d / 2], [0, 100]);
            } else if (p.trType === "fadeWhite") {
                addFlashSolid(comp, [1, 1, 1], "Fade " + (i + 1), [p.at - d / 2, p.at, p.at + d / 2], [0, 100, 0]);
            } else if (p.trType === "flash") {
                addFlashSolid(comp, [1, 1, 1], "Flash " + (i + 1), [p.at, p.at + d], [90, 0]);
            } else if (p.trType === "punch") {
                var big = base * 1.25;
                var cur = scaleProp.numKeys > 0 ? scaleProp.valueAtTime(p.at + d, false) : [base, base, base];
                scaleProp.setValueAtTime(p.at, [big, big, big]);
                scaleProp.setValueAtTime(p.at + d, cur);
                easeAllKeys(scaleProp);
            } else {
                throw new Error("Clip " + (i + 1) + ": unknown transition '" + p.trType + "' (cut, crossfade, fadeBlack, fadeWhite, flash, punch).");
            }
        }

        var effects = spec.effects || [];
        for (var e = 0; e < effects.length; e++) {
            var fxSpec = effects[e];
            var fx = layer.property("ADBE Effect Parade").addProperty(fxSpec.matchName || fxSpec.name);
            if (!fx) {
                throw new Error("Effect not found: " + (fxSpec.matchName || fxSpec.name));
            }
            var settings = fxSpec.settings || {};
            for (var key in settings) {
                if (settings.hasOwnProperty(key)) {
                    var fxProp = fx.property(key);
                    if (!fxProp) {
                        throw new Error("Effect '" + fx.name + "' has no property '" + key + "'.");
                    }
                    fxProp.setValue(settings[key]);
                }
            }
        }
        layers.push({ layer: layer, at: p.at, end: p.at + p.len });
    }

    var musicLayer = null;
    if (hasMusic) {
        var m = args.music;
        var musicItem = editItem(m, folder);
        musicLayer = comp.layers.add(musicItem);
        musicLayer.moveToEnd();
        musicLayer.startTime = -(hasValue(m.start) ? Number(m.start) : 0);
        musicLayer.inPoint = 0;
        musicLayer.outPoint = comp.duration;
        var levels = musicLayer.property("ADBE Audio Group").property("ADBE Audio Levels");
        var db = hasValue(m.volume) ? Number(m.volume) : 0;
        levels.setValue([db, db]);
        if (hasValue(m.fadeIn) && m.fadeIn > 0) {
            levels.setValueAtTime(0, [-48, -48]);
            levels.setValueAtTime(Number(m.fadeIn), [db, db]);
        }
        if (hasValue(m.fadeOut) && m.fadeOut > 0) {
            levels.setValueAtTime(comp.duration - Number(m.fadeOut), [db, db]);
            levels.setValueAtTime(comp.duration, [-48, -48]);
        }
    }

    var markers = args.markers || [];
    for (i = 0; i < markers.length; i++) {
        comp.markerProperty.setValueAtTime(Number(markers[i].time), new MarkerValue(markers[i].comment || ""));
    }
    if (args.open !== false) {
        comp.openInViewer();
    }
    var placed = [];
    for (i = 0; i < layers.length; i++) {
        placed.push({ id: layers[i].layer.id, name: layers[i].layer.name, at: layers[i].at, end: layers[i].end });
    }
    if (folder && folder.numItems === 0) {
        folder.remove();
    }
    return {
        status: "success",
        composition: { id: comp.id, name: comp.name, width: comp.width, height: comp.height, frameRate: comp.frameRate, duration: comp.duration },
        clips: placed,
        music: musicLayer ? layerSummary(musicLayer) : undefined
    };
}

// ---------------------------------------------------------------------------
// Face tracks: nulls, masks, blur and auto-reframe
// ---------------------------------------------------------------------------

// Bezier ellipse around a face box (layer pixels).
function faceEllipse(cx, cy, w, h, pad) {
    var rx = w / 2 * pad;
    var ry = h / 2 * pad * 1.15;
    var k = 0.5523;
    var shape = new Shape();
    shape.vertices = [[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]];
    shape.inTangents = [[-rx * k, 0], [0, -ry * k], [rx * k, 0], [0, ry * k]];
    shape.outTangents = [[rx * k, 0], [0, ry * k], [-rx * k, 0], [0, -ry * k]];
    shape.closed = true;
    return shape;
}

// Sample columns: t, cx, cy, w, h, score, rEyeX, rEyeY, lEyeX, lEyeY, ...
function faceTimes(layer, track) {
    var times = [];
    for (var i = 0; i < track.samples.length; i++) {
        times.push(sourceToCompTime(layer, track.samples[i][0]));
    }
    return times;
}

function addFaceMasks(layer, tracks, args) {
    var pad = hasValue(args.padding) ? Number(args.padding) : 1.3;
    var masks = [];
    for (var i = 0; i < tracks.length; i++) {
        var tr = tracks[i];
        var mask = layer.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
        mask.name = "Face " + tr.id;
        mask.maskMode = MaskMode.ADD;
        var shapes = [];
        for (var s = 0; s < tr.samples.length; s++) {
            var p = tr.samples[s];
            shapes.push(faceEllipse(p[1], p[2], p[3], p[4], pad));
        }
        mask.property("ADBE Mask Shape").setValuesAtTimes(faceTimes(layer, tr), shapes);
        if (hasValue(args.feather)) {
            mask.property("ADBE Mask Feather").setValue([Number(args.feather), Number(args.feather)]);
        }
        masks.push(mask.name);
    }
    return masks;
}

function applyFaces(args) {
    var comp = resolveComp(args);
    var layer = resolveLayer(comp, args, true);
    var tracks = args.tracks || [];
    if (tracks.length === 0) {
        throw new Error("No face tracks to apply.");
    }
    var mode = args.mode || "null";
    var result = { status: "success", mode: mode, layer: layerSummary(layer), created: [] };
    var i;
    var s;

    if (mode === "null") {
        for (i = 0; i < tracks.length; i++) {
            var tr = tracks[i];
            var times = faceTimes(layer, tr);
            var nul = comp.layers.addNull(comp.duration);
            nul.name = (args.name || "Face") + " " + tr.id;
            nul.moveBefore(layer);
            nul.parent = layer;
            var pos = [];
            var rot = [];
            var size = [];
            for (s = 0; s < tr.samples.length; s++) {
                var p = tr.samples[s];
                pos.push([p[1], p[2]]);
                // Head tilt from the line between the eyes (image left eye to image right eye).
                rot.push(Math.atan2(p[9] - p[7], p[8] - p[6]) * 180 / Math.PI);
                size.push(p[4]);
            }
            var transform = nul.property("ADBE Transform Group");
            transform.property("ADBE Position").setValuesAtTimes(times, pos);
            if (args.rotation !== false) {
                transform.property("ADBE Rotate Z").setValuesAtTimes(times, rot);
            }
            var slider = nul.property("ADBE Effect Parade").addProperty("ADBE Slider Control");
            slider.name = "Face Height";
            slider.property(1).setValuesAtTimes(times, size);
            nul.inPoint = Math.max(0, times[0]);
            nul.outPoint = Math.min(comp.duration, times[times.length - 1] + comp.frameDuration);
            result.created.push(layerSummary(nul));
        }
        result.note = "Each null is parented to the footage layer and follows the face (position, head tilt; 'Face Height' slider in pixels). Parent text or graphics to it.";
        return result;
    }

    if (mode === "mask") {
        result.masks = addFaceMasks(layer, tracks, args);
        return result;
    }

    if (mode === "blur") {
        var dup = layer.duplicate();
        dup.name = layer.name + " - face blur";
        var parade = dup.property("ADBE Mask Parade");
        for (s = parade.numProperties; s >= 1; s--) {
            parade.property(s).remove();
        }
        addFaceMasks(dup, tracks, { padding: hasValue(args.padding) ? args.padding : 1.4, feather: hasValue(args.feather) ? args.feather : 10 });
        if (args.style === "blur") {
            var blur = dup.property("ADBE Effect Parade").addProperty("ADBE Gaussian Blur 2");
            blur.property(1).setValue(hasValue(args.amount) ? Number(args.amount) : 60);
            try { blur.property("ADBE Gaussian Blur 2-0003").setValue(1); } catch (eRepeat) {}
        } else {
            var mosaic = dup.property("ADBE Effect Parade").addProperty("ADBE Mosaic");
            var blocks = hasValue(args.amount) ? Number(args.amount) : 24;
            mosaic.property(1).setValue(blocks);
            mosaic.property(2).setValue(Math.round(blocks * comp.height / comp.width));
        }
        result.created.push(layerSummary(dup));
        return result;
    }

    if (mode === "reframe") {
        // A new comp (default 9:16) whose framing follows args.focus [[t, x, y], ...] in source pixels/time.
        var item = layer.source;
        if (!item || !(item.width > 0)) {
            throw new Error("Reframe needs a footage layer.");
        }
        var w = hasValue(args.width) ? Number(args.width) : 1080;
        var h = hasValue(args.height) ? Number(args.height) : 1920;
        var fc = app.project.items.addComp(args.name || (layer.name + " reframe"), w, h, 1, item.duration, comp.frameRate);
        var rl = fc.layers.add(item);
        var iw = item.width * (item.pixelAspect || 1);
        var sc = Math.max(w / iw, h / item.height) * (hasValue(args.zoom) ? Number(args.zoom) / 100 : 1);
        rl.property("ADBE Transform Group").property("ADBE Scale").setValue([sc * 100, sc * 100]);
        var anchor = rl.property("ADBE Transform Group").property("ADBE Anchor Point").value;
        var focus = args.focus || [];
        var ftimes = [];
        var fpos = [];
        var maxX = (iw * sc - w) / 2;
        var maxY = (item.height * sc - h) / 2;
        for (s = 0; s < focus.length; s++) {
            var px = w / 2 - sc * (focus[s][1] - anchor[0]);
            var py = h / 2 - sc * (focus[s][2] - anchor[1]);
            px = Math.max(w / 2 - maxX, Math.min(w / 2 + maxX, px));
            py = Math.max(h / 2 - maxY, Math.min(h / 2 + maxY, py));
            ftimes.push(focus[s][0]);
            fpos.push([px, py]);
        }
        if (ftimes.length) {
            rl.property("ADBE Transform Group").property("ADBE Position").setValuesAtTimes(ftimes, fpos);
        }
        fc.openInViewer();
        result.composition = { id: fc.id, name: fc.name, width: w, height: h, duration: fc.duration };
        result.created.push(layerSummary(rl));
        return result;
    }
    throw new Error("Unknown mode '" + mode + "' (null, mask, blur, reframe).");
}

var COMMANDS = {
    ping: ping,
    getProjectInfo: getProjectInfo,
    listCompositions: listCompositions,
    getLayerInfo: getLayerInfo,
    createComposition: createComposition,
    createTextLayer: createTextLayer,
    createShapeLayer: createShapeLayer,
    createSolidLayer: createSolidLayer,
    createAdjustmentLayer: createAdjustmentLayer,
    setLayerProperties: setLayerProperties,
    setLayerKeyframe: setLayerKeyframe,
    setLayerExpression: setLayerExpression,
    applyEffect: applyEffect,
    applyEffectTemplate: applyEffectTemplate,
    listLayerEffects: listLayerEffects,
    listAvailableEffects: listAvailableEffects,
    setEffectProperty: setEffectProperty,
    setEffectKeyframe: setEffectKeyframe,
    applyLayerPreset: applyLayerPreset,
    removeLayerEffect: removeLayerEffect,
    centerLayers: centerLayers,
    getLayerClipFrames: getLayerClipFrames,
    getLayerAudioInfo: getLayerAudioInfo,
    setLayerAudioLevels: setLayerAudioLevels,
    addMarker: addMarker,
    addMarkersFromArray: addMarkersFromArray,
    bridgeTestEffects: bridgeTestEffects,
    renderFramePreview: renderFramePreview,
    importFootage: importFootage,
    duplicateLayer: duplicateLayer,
    deleteLayer: deleteLayer,
    moveLayer: moveLayer,
    setLayerParent: setLayerParent,
    precomposeLayers: precomposeLayers,
    saveProject: saveProject,
    addToRenderQueue: addToRenderQueue,
    executeScript: executeScript,
    getProperties: getProperties,
    setProperty: setProperty,
    addProperty: addProperty,
    removeProperty: removeProperty,
    getKeyframes: getKeyframes,
    editKeyframes: editKeyframes,
    getSelection: getSelection,
    runMenuCommand: runMenuCommand,
    findExpressionErrors: findExpressionErrors,
    batch: runBatch,
    describeComp: describeComp,
    tryChange: tryChange,
    undo: undo,
    exportAnimation: exportAnimation,
    applyAnimation: applyAnimation,
    copyAnimation: copyAnimation,
    newProject: newProject,
    openProject: openProject,
    closeProject: closeProject,
    getAttributes: getAttributes,
    setAttributes: setAttributes,
    callMethod: callMethod,
    addLayer: addLayer,
    setSelection: setSelection,
    listFonts: listFonts,
    getRenderQueue: getRenderQueue,
    renderFrames: renderFrames,
    setCompSettings: setCompSettings,
    setup3d: setup3d,
    drawShapes: drawShapes,
    rotoMask: rotoMask,
    applyTrack: applyTrack,
    testExpression: testExpression,
    getMediaSource: getMediaSource,
    addTimedMarkers: addTimedMarkers,
    addCaptions: addCaptions,
    buildEdit: buildEdit,
    applyFaces: applyFaces
};

// Commands that manage their own undo steps (they must not run inside another undo group).
var SELF_MANAGED_UNDO = { tryChange: true, undo: true, newProject: true, openProject: true, closeProject: true, saveProject: true };

function executeCommand(commandData) {
    var command = commandData.command;
    var args = commandData.args || {};
    var requestId = commandData.id || null;
    var handler = COMMANDS.hasOwnProperty(command) ? COMMANDS[command] : null;
    var useUndoGroup = handler && !READ_ONLY_COMMANDS[command] && !SELF_MANAGED_UNDO[command];
    var started = new Date().getTime();
    var resultString;

    setStatus("Running: " + command);
    logToPanel("Running " + command + (requestId ? " (" + requestId.substring(0, 8) + ")" : ""));

    try {
        if (!handler) {
            resultString = JSON.stringify({ status: "error", message: "Unknown command: " + command });
        } else {
            if (useUndoGroup) {
                app.beginUndoGroup("MCP: " + command);
            }
            try {
                var raw = handler(args);
                resultString = (typeof raw === "string") ? raw : JSON.stringify(raw);
            } finally {
                if (useUndoGroup) {
                    app.endUndoGroup();
                }
            }
        }
    } catch (error) {
        resultString = JSON.stringify({
            status: "error",
            command: command,
            message: error.toString(),
            line: error.line
        });
    }

    var resultObj;
    try {
        resultObj = JSON.parse(resultString);
    } catch (parseError) {
        resultObj = { status: "success", raw: resultString };
    }
    if (resultObj === null || typeof resultObj !== "object" || resultObj instanceof Array) {
        resultObj = { status: "success", result: resultObj };
    }
    resultObj._requestId = requestId;
    resultObj._commandExecuted = command;
    resultObj._responseTimestamp = new Date().getTime();
    resultObj._durationMs = resultObj._responseTimestamp - started;

    try {
        writeTextFileAtomic(getResultFilePath(), JSON.stringify(resultObj, null, 2));
    } catch (writeError) {
        logToPanel("ERROR writing result: " + writeError.toString());
    }

    var failed = resultObj.status === "error" || resultObj.success === false;
    setStatus((failed ? "Failed: " : "Done: ") + command);
    logToPanel((failed ? "Failed " : "Done ") + command + " in " + resultObj._durationMs + " ms" +
        (failed && resultObj.message ? " - " + resultObj.message : ""));
}

function markCommand(commandData, status) {
    try {
        commandData.status = status;
        writeTextFileAtomic(getCommandFilePath(), JSON.stringify(commandData, null, 2));
    } catch (e) {
        logToPanel("Error updating command status: " + e.toString());
    }
}

function setStatus(text) {
    try {
        statusText.text = text;
    } catch (e) {}
}

function logToPanel(message) {
    try {
        var timestamp = new Date().toLocaleTimeString();
        var text = timestamp + ": " + message + "\n" + logText.text;
        if (text.length > 20000) {
            text = text.substring(0, 20000);
        }
        logText.text = text;
    } catch (e) {}
}

function checkForCommands() {
    if (isChecking) {
        return;
    }
    isChecking = true;

    try {
        var content = readTextFile(getCommandFilePath());
        if (content) {
            var commandData = null;
            try {
                commandData = JSON.parse(content);
            } catch (parseError) {
                commandData = null; // Partially written; try again on the next tick.
            }

            if (commandData && commandData.status === "pending" && commandData.id !== lastRequestId) {
                lastRequestId = commandData.id;
                var age = commandData.timestampMs ? (new Date().getTime() - Number(commandData.timestampMs)) : 0;
                if (age > STALE_COMMAND_MS) {
                    logToPanel("Skipped stale command " + commandData.command + " (" + Math.round(age / 1000) + " s old)");
                    markCommand(commandData, "stale");
                } else {
                    markCommand(commandData, "running");
                    executeCommand(commandData);
                }
            }
        }
    } catch (e) {
        logToPanel("Error checking for commands: " + e.toString());
    }

    isChecking = false;
}

// ---------------------------------------------------------------------------
// Start-up. The bridge runs with or without a visible panel:
// - from Scripts/Startup (AE_MCP_HEADLESS is set) it starts when After Effects launches;
// - from Window > mcp-bridge-auto.jsx it shows a dockable panel (which reopens with the workspace).
// Either way there is one polling task per session, and closing the panel does not stop it.
// ---------------------------------------------------------------------------

var aeVersion = parseFloat(app.version);
var statusText = null;
var logText = null;
var allowScriptsCheckbox = null;

function rawScriptsAllowed() {
    try {
        return !!(allowScriptsCheckbox && allowScriptsCheckbox.value);
    } catch (e) {
        return false;
    }
}

function startBridgeTask() {
    try {
        if ($.global.AE_MCP_TASK_ID) {
            app.cancelTask($.global.AE_MCP_TASK_ID);
        }
    } catch (e) {}
    $.global.AE_MCP_TASK_ID = app.scheduleTask("checkForCommands()", checkInterval, true);
}

function buildPanel(container) {
    var docked = container instanceof Panel;
    var panel = docked ? container : new Window("palette", "MCP Bridge", undefined, { resizeable: true });
    panel.orientation = "column";
    panel.alignChildren = ["fill", "top"];
    panel.spacing = 6;
    panel.margins = 8;
    statusText = panel.add("statictext", undefined, "Bridge running - commands run automatically.");
    statusText.alignment = ["fill", "top"];
    logText = panel.add("edittext", undefined, "", { multiline: true, readonly: true, scrolling: true });
    logText.alignment = ["fill", "fill"];
    logText.preferredSize = [320, 160];
    allowScriptsCheckbox = panel.add("checkbox", undefined, "Allow raw ExtendScript (execute-script)");
    allowScriptsCheckbox.value = false;
    var checkButton = panel.add("button", undefined, "Check now");
    checkButton.onClick = function () {
        checkForCommands();
    };
    if (docked) {
        panel.layout.layout(true);
        panel.onResizing = panel.onResize = function () {
            this.layout.resize();
        };
    } else {
        panel.onResizing = panel.onResize = function () {
            this.layout.resize();
        };
        panel.center();
        panel.show();
    }
}

startBridgeTask();
if (typeof AE_MCP_HEADLESS === "undefined" || !AE_MCP_HEADLESS) {
    buildPanel(this);
}
// The startup copy's flag is a global: clear it so a panel opened later (Window menu, or one
// After Effects restores with the workspace) still draws its UI instead of an empty box.
AE_MCP_HEADLESS = false;
logToPanel("MCP Bridge v" + BRIDGE_VERSION + " running (After Effects " + app.version + ")");
logToPanel("Command file: " + getCommandFilePath());
