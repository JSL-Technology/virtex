<!-- Source: https://fluent2.microsoft.design/components/web/react/core/menu/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Menu Preview

A menu is a hidden list of options that is shown when someone interacts with a trigger component, like a button, an avatar, or an icon.

Usually, the options in a menu initiate an immediate action or navigate someone to a new context. If you need to collect information from people, try a [select](https://fluent2.microsoft.design/components/web/react/core/select/usage), [dropdown](https://fluent2.microsoft.design/components/web/react/core/dropdown/usage), or [combobox](https://fluent2.microsoft.design/components/web/react/core/combobox/usage) instead.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/ttd17t?file=/example.tsx)

## Resources

[

Menu storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-menu-menu--docs)

[

Menu storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-menu--docs)

[

Menu pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/)

[

Menu migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-menu-migration--docs)

* * *

## Types

 ![Menu default](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu1.YH48upVB.webp&w=728&h=440&f=png)

Default

The default menu option treats each menu item as a button that initiates an action.

 ![Menu checkbox](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu2.DXGAxSMD.webp&w=728&h=440&f=png)

Checkbox

The checkbox menu option lets people select multiple items from the menu, like when filtering a list by multiple criteria.

 ![Menu radio](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu3.DbFBeNUd.webp&w=728&h=440&f=png)

Radio

The radio menu option lets people select one menu item that turns a setting on or off, like sorting a list by one criterion or applying a text formatting style.

* * *

## Layout

### Grouping options

Options in a menu should be listed in an order that makes sense, like most frequent actions first or most dangerous actions last.

 ![Menu with MenuGroupHeader](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu4.Dxar3Vk6.webp&w=1536&h=840&f=png)

Group items to make them easier to scan

 ![Menu with MenuDivider](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu5.DI5410fu.webp&w=1536&h=840&f=png)

Use a divider for more visual distinction between groups

* * *

## Behavior

### Text wrapping

Menus have a max width of 300 pixels. By default, menu items that have long labels will wrap onto the next line if they go over this width. One menu item on multiple lines may cause confusion when scanning a long list, so avoid long labels.

 ![Text wrapping correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu6.BQkJITGM.webp&w=728&h=440&f=png)

 ![Text wrapping incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu7.DT94STwx.webp&w=728&h=440&f=png)

### Submenus

Sometimes, an option in a menu can open additional related options in a new submenu. In these scenarios, be sure to add an `aria-label` to the trigger component for people who use screen readers.

It’s best to avoid nesting too many menus whenever possible since they can be difficult to invoke and make it hard to remember the original context.

 ![Submenus](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu8.DscWv_qP.webp&w=1536&h=840&f=png)

* * *

## Content

### Labels

Keep menu item labels brief. For menu items that trigger actions, use verbs that will reflect what will happen when someone selects that item.

 ![Labels](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu9.CAn7uesQ.webp&w=1536&h=840&f=png)

For menu items that represent options or settings, a noun or short phrase is best. Use sentence-style capitalization and skip the period. For more info, see [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) and [Periods](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751) in the Microsoft Writing Style Guide.

 ![Sentence style capitalization](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu10.j6IxiB-d.webp&w=1536&h=840&f=png)

### Secondary content

The secondary content slot should only be used to provide keyboard shortcuts that will have the same result as selecting the item from the menu. For more info, see [Keys and keyboard shortcuts](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=27401) in the Microsoft Writing Style Guide.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fmenu11.Dgwd1H_f.webp&w=1536&h=520&f=png)
