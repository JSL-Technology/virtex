<!-- Source: https://fluent2.microsoft.design/components/web/react/core/checkbox/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Checkbox Preview

Checkboxes let people select multiple options from a group or switch a single option on or off.

To restrict someone to picking one option, try a [radio group](https://fluent2.microsoft.design/components/web/react/core/radiogroup/usage) or [dropdown](https://fluent2.microsoft.design/components/web/react/core/dropdown/usage). Checkboxes don't trigger an immediate change and require a submission step, like selecting a button. If you need a component that has immediate effect, try a [switch](https://fluent2.microsoft.design/components/web/react/core/switch/usage).

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/zy79ix?file=/example.tsx)

## Resources

[

Checkbox storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-checkbox--docs)

[

Checkbox storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-checkbox--docs)

[

Checkbox pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/)

[

Checkbox migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-checkbox-migration--docs)

* * *

## Behavior

 ![Behavior](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox3.MZOF-C3R.webp&w=1536&h=840&f=png)

**Indeterminate state**

If one checkbox can control a subset of options, selecting or clearing the parent checkbox selects or clears all of the children. Use an indeterminate state to show when some, but not all, of the options are selected.

Create a visual separation between parent and child checkboxes to increase scannability. For example, indenting the children makes it easy to infer what will happen if someone selects the parent.

* * *

## Layout

 ![Checkbox single](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox1.DB9pSPgG.webp&w=728&h=480&f=png)

Single

Use a single checkbox when there’s a yes or no choice to make.

 ![Checkbox group](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox2.7yeVQrX9.webp&w=728&h=480&f=png)

Group

Use a checkbox group when someone can select multiple options. It’s best to limit checkbox groups to seven options. If you have more than seven, consider splitting them into separate groups to make them easier to scan or tuck them away in a combobox or dropdown.

* * *

## Accessibility

Checkbox groups should be associated with a descriptive [label](https://fluent2.microsoft.design/components/web/react/core/label/usage) component. Use the checkbox field component for built-in label functionality.

Passing the label prop within the `checkbox` provides a text label for single checkboxes.

* * *

## Content

 ![Content](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox4.DvFBrOsK.webp&w=1536&h=440&f=png)

1.  **Group label** (optional) describes a group of checkboxes.
2.  **Checkbox label** (required) clearly communicates what will happen if the checkbox is selected.

### Keep it short and clear

Checkbox labels should be concise and scannable. Use sentence fragments instead of full sentences and steer clear of multiple sentences unless it’s necessary.

Avoid labels that make a negative statement, which can be confusing. Stick with statements that make it obvious that checked means yes.

 ![Short and clear correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox5.sirdHGbj.webp&w=728&h=440&f=png)

 ![Short and clear incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox6.3sFadVSX.webp&w=728&h=440&f=png)

### Capitalize the first word and skip the period

Use sentence style capitalization—only capitalize the first word. For more info, see [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) in the Microsoft Writing Style Guide. Don’t use end punctuation unless the checkbox label requires multiple sentences.

 ![Capitalization](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox7.DEqnSNBB.webp&w=1536&h=440&f=png)

### When to make it personal

It’s common, but not required, to use first person pronouns (I, me, my) to show someone’s control over an action or to distinguish a person’s content from someone else’s content. For more information, see [Person](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=25524) in the Microsoft Writing Style Guide.

 ![How to make it personal](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox8.D9K_hE4I.webp&w=1536&h=440&f=png)

### Group options for scannability

Use a [label](https://fluent2.microsoft.design/components/web/react/core/label/usage) component to describe a group of checkboxes. If there are selection requirements, include them in the label.

The options in a checkbox group should follow a consistent structure. For example, options should be all nouns or all verbs. Mixing structure makes a list harder to scan. Try not to repeat words in each option. Instead, include repeated words in the group label to keep the options concise.

 ![Group options](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fcheckbox9.D6VBFK6v.webp&w=1536&h=440&f=png)

### Logical order

List options in a logical order, like smallest to largest, or simplest to most complex. If safety and security are factors, list options from safest to riskiest to help prevent loss of data or system access.

If you list options in alphabetical order, keep in mind the order may change if the text is localized.
