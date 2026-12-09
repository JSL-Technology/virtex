<!-- Source: https://fluent2.microsoft.design/components/web/react/core/select/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Select Preview

A select lets people choose a single option from a list of at least four options. Selects use browser native styling for the listed options. They are ideal for data submission in forms and ease of use on mobile platforms.

If you need to control the styles or format the options in the list, try a [dropdown](https://fluent2.microsoft.design/components/web/react/core/dropdown/usage). If you need to let someone type in the visible field to submit a free form answer, or to filter the list of options, try a [combobox](https://fluent2.microsoft.design/components/web/react/core/combobox/usage). For a standardized form component including helper text and validation styles, use the select [field](https://fluent2.microsoft.design/components/web/react/core/field/usage) component.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/ctc24e?file=/example.tsx)

## Resources

[

Select storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-select--docs)

* * *

## Behavior

### Default selection

On first render, selects will show the first option in the menu as the default selection. You can change the default selection by defining the `defaultValue` prop on the select element or by using the `selected` prop on the appropriate option element.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fselect1.DMJ8LDJ_.webp&w=1536&h=520&f=png)

Default selection behavior

* * *

## Content

Use descriptive labels that tell people what they can find in the menu. Single words or short phrases are best.

Write select options using parallel construction, for example all nouns or all verbs, but don’t repeat the same word or phrase at the beginning of each option. If “none” is an option, include it.

Use sentence-style capitalization—only capitalize the first word. For more info, see [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) in the Microsoft Writing Style Guide.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fselect2.46ag8t1O.webp&w=1536&h=440&f=png)
