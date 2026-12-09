<!-- Source: https://fluent2.microsoft.design/components/web/react/core/toolbar/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Toolbar Preview

A toolbar gives access to frequently used actions related to someone’s current view or task, like text formatting in an editor.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/fz5qkf?file=/example.tsx)

## Resources

[

Toolbar storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-toolbar--docs)

[

Toolbar pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/)

* * *

## Behavior

### Overflow

A toolbar will grow to fit its parent container but will never wrap onto a second line. In cases where there are more options than can fit, use the `overflow` utility. This changes the last option to an overflow menu button that surfaces the rest of the toolbar options. Use a text label along with the toolbar item icon in the overflow menu.

 ![toolbar overflow](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F9211ab5a5e6780edf3b8c1279b4492cefee2cb5a.BmXmxxYW.webp&w=1536&h=840&f=png)

* * *

## Layout

### Create logical groupings

Actions in a toolbar should be logically grouped to help people find related subtasks. Use dividers and white space to communicate groupings. For example, group text decoration options like bold, italic, and strikethrough. Then, use a divider to separate them from paragraph formatting options like indentations and lists.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F7d47dbed8b27516f19c45f8c30fe8260288f5463.a_CAuj0t.webp&w=1536&h=440&f=png)

If there are destructive actions or actions that can affect the status of someone’s work, group them away from other options.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F8b7ba3e33b7bf610d141c12fe9654e4daf5ae4da.lb_R3NwI.webp&w=1536&h=440&f=png)

### Toolbars support the main task

Place toolbars so that they’re useful when people need them, with the commands that people are most likely to want. For example, in a text editing app where someone’s focus is always on creating content, it makes sense to have the toolbar with formatting options pinned to the top of the app.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F2307315032a4c1f14da8bdaed79173faf42c0232.BUWMxLaj.webp&w=1536&h=840&f=png)

When a toolbar isn’t supporting the main task, add an option for it to be hidden so that people can focus without distractions.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fea8184ae42e765bcdae79c9b1a38f4ce2a3544d9.Ck0N_EUL.webp&w=1536&h=840&f=png)

* * *

## Accessibility

### Identify multiple toolbars

If an app contains more than one toolbar, each one should be labeled using `aria-label` or `aria-labelledby` if there’s an available text label.

### Icons as button labels

Toolbars can use icons as button labels as a space-saving measure when there are many options to present. It’s important to use icons that are familiar and not force people to guess what each icon does. Make sure to provide text labels with a tooltip for visual users and with `aria-labels` for people who use screen readers.

* * *

## Content

Keep text labels on toolbar buttons or in tooltips brief. They should clearly communicate what will happen if that option is selected. Use sentence case and no end punctuation.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fc5d4b106a64a6191534565a84ff46339af74817b.LMNZ4_Bo.webp&w=1536&h=840&f=png)
