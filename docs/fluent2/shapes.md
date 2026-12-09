<!-- Source: https://fluent2.microsoft.design/shapes/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Shapes

Shapes help make UI personable, easier to process, and recognizable at a glance. Selecting the correct shape for components builds consistent visual vocabulary and narrative.

Form, corner radius, and stroke are the properties used to define shapes.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-hero-01.D67CjtNz.webp&w=1536&h=940&f=png)

* * *

## Forms

Fluent components use four simple forms: rectangle, circle, pill, and beak.

 ![Rectangle forms](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-forms-01.CV9lL1mT.webp&w=728&h=440&f=png)

Rectangle

The rectangle is the basic shape for most common components and containers, like buttons, textareas, menus, cards, and images.

 ![Circle forms](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-forms-02.9SJDcfRS.webp&w=728&h=440&f=png)

Circle

Circles are used for avatars and other components displaying or representing people.

 ![Pill forms](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-forms-03.6hexUD99.webp&w=728&h=440&f=png)

Pill

A pill can represent paths like a slider’s track or a toggle’s channel. Pills can also show tags, keywords, or a selection in a list.

 ![Beak forms](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-forms-04.RLQI50ij.webp&w=728&h=440&f=png)

Beak

A beak offers a reference point for floating surfaces associated with a single object, like callouts or popovers.

Forms are then distinguished from their surroundings either by fills or borders.

 ![Fill forms](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-forms-05.DhO0W834.webp&w=728&h=450&f=png)

Fill

Fill styles can define and emphasize a shape.

 ![Border forms](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-forms-06.BlcOO8bN.webp&w=728&h=440&f=png)

Border

Borders identify the bounding container on unfilled shapes, like cards.

* * *

## Corner radius

In most cases, corner radiuses on rectangle shapes are 4 pixels by default. For shapes smaller than 32 pixels, the corner angle is reduced to 2 pixels. For large and extra-large components, 8 pixel and 12 pixel angles are used. Follow iOS and Android guidelines for mobile contexts.

 ![Corner radius overview](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-cornerradius-01.Bhn65Gvq.webp&w=1536&h=440&f=png)

### Corner radius tokens

Use these radius tokens to change the corner radius on elements.

| Token | Usage | Value |
| --- | --- | --- |
| None | Navigation bars, tab bars | 0 pixels |
| Small | Small badges | 2 pixels |
| Medium | Buttons, dropdown | 4 pixels |
| Large | Large buttons | 8 pixels |
| X-Large | Button sheets, popovers | 12 pixels |
| Circle | Personas | 50% |

Fluent uses rounded corner styles in three areas of UI components: rectangular elements, flyout elements, and pill-shaped or round elements.

 ![Rounded corners in rectangles, flyouts, pills](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-cornerradius-02.Qdn2C-XV.webp&w=1536&h=740&f=png)

### When to avoid rounded corners

There are instances by default when the corner of a component should not be rounded, like when it would result in awkward gaps.

 ![Avoid unnecessary spaces](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-cornerradius-03.D70MlS4K.webp&w=728&h=440&f=png)

Avoid unnecessary spaces

Be sure to exclude space between multiple UI elements in a single container. For example, both parts of a split button.

 ![Skip rounded corners at the screen's edge](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-cornerradius-04.MIgt2ylE.webp&w=728&h=440&f=png)

Skip rounded corners at the screen’s edge

Rounded corners are not necessary for components that reach the edge of the screen.

* * *

## Stroke

Apply stroke properties to create lines, arrows, borders, and vector networks. You can control the weight of the stroke, color, distribution, and endpoint properties.

 ![Stroke overview](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-stroke-01.2G9h95a8.webp&w=1536&h=740&f=png)

### Stroke Thickness

Change line thickness with stroke tokens.

| Token | Web | Mobile |
| --- | --- | --- |
| Thin | 1 pixel | 1 pixel |
| Thick | 2 pixels | 2 pixels |
| Thicker | 3 pixels | 4 pixels |
| Thickest | 4 pixels | 6 pixels |

To achieve correct visual weight, consider the size of the element when determining the stroke thickness. For example, on an avatar activity ring, strokes scale from a 2 pixel ring for smaller avatars to a 4 pixel ring for larger avatars. The visual weight feels consistent as the element scales up or down.

 ![Consider the size of the element when determining the stroke thickness](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-stroke-02.D0aINjsA.webp&w=1536&h=440&f=png)

### Stroke dash array

Strokes can collect double values that indicate the pattern of dashes and gaps used to outline shapes or use as brushes. Scale everything proportionally based on stroke thickness (n) by following the simple equation for each dash array.

 ![Stroke thickness chart](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-stroke-05.BPtPZ4r-.png&w=1536&h=728&f=png)

### Stroke caps

Use the listed radius tokens to round the caps of strokes for a consistent feel.

 ![Use rounded corners](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-stroke-03.DFP84NvK.webp&w=728&h=440&f=png)

Use rounded corners

 ![Avoid square stroke caps](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fdesignlanguage-shapes-stroke-04.DoRpAcja.webp&w=728&h=440&f=png)

Avoid square stroke caps
