<!-- Source: https://fluent2.microsoft.design/components/web/react/core/tag/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Tag

A tag is a representation of a value that someone has picked, like recipients for an email or categories on a planner task.

Tags create a visual pattern that lets people know they can change or remove the selection. To show system-generated data that people can’t change, use a [badge](https://fluent2.microsoft.design/components/web/react/core/badge/usage) instead.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/z897gx?file=/example.tsx)

## Resources

[

Tag storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-tag-tag--docs)

* * *

## Types

 ![Tag type](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F4ad847815d07526ac6230ba616f9eb35ebb9b2e1.D-cWPD9l.webp&w=1456&h=880&f=png)

Tag

Use a tag when you only need to provide information and when the only possible action is dismissal.

 ![Interaction tag type](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fee46bf492982634cc291b4483efc64a3a4129559.DI_EeySp.webp&w=1456&h=880&f=png)

Interaction tag

Use an interaction tag when you can provide more information or actions related to what the tag represents.

* * *

## Behavior

### Dismissal

Both tag types are optionally dismissible. Enable dismissal actions to let people undo their choices. For example, selecting the dismiss action on a category tag in a Planner task clears the selection and removes the tag from view.

 ![Tag dismissal](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F4c74ea2a8fec4e57297e577f2de538497d4f1125.BiwJmDMk.webp&w=3136&h=880&f=png)

Non-dismissible tags communicate that a selection is not editable in the current context. Use them to continue the visual pattern that people can change the selection when they enter an editable state.

 ![Non dismissable tags](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F8cbdf7cb1d87e428308ada52e5ce1e62d7fe97e5.BzodiXcu.webp&w=3136&h=880&f=png)

### Interaction tag primary and secondary actions

In addition to dismissibility, interaction tags can have one other action. Don’t include actions that may be irrelevant or disruptive to the task at hand. The primary action should directly relate to the object the tag represents. For example, selecting a tag that represents a person might open a popover that shows more information about that person.

 ![Tag action](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F4e3985b91ae672f6719f35f36a5e3254eda8f765.C3VdVD7b.webp&w=3136&h=1680&f=png)

The secondary action in an interaction tag is always dismiss.

 ![Secondary tag action](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F746893bcf846fe4120a152544ec6cbe7085acf48.BF85QcGt.webp&w=3136&h=880&f=png)

### Reflow and overflow

By default, tags will reflow onto the next line if they can’t fit the container.

Optionally, you can include an overflow tag by using a tag of the same size and changing the primary text to +n, where n is the number of tags not displayed.

Tags that represent overflow must be interaction tags, so that people can interact to get more information.

 ![Tags width wrapping behavior](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ff30cafa8d40d3fffe16f6904ec882dd823876c1d.BzlAPub9.webp&w=3136&h=1680&f=png)

Tags with wrapping behavior

 ![Tags with overflow behavior](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Facf2e3eccb99e7080f17ccdf9bbd009af1d7e9c1.SlP3eFM6.webp&w=3136&h=1680&f=png)

Tags with overflow behavior

Consider a person’s goals when applying reflow and overflow behavior. For example, if it’s helpful for someone to see a list of tags to edit or remove them, make sure they wrap so all tags are visible.

* * *

## Layout

Minimally, there should be 4 pixels of space between extra small tags, 6 pixels between small tags, and 8 pixels between medium tags.

Read the [layout and spacing guidelines](https://fluent2.microsoft.design/layout) to learn how to appropriately apply space around tags.

 ![Tag size medium](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F02954951f6c1cf1fccc53165ff39bc19774b3e9e.DHgLUyUb.webp&w=3136&h=880&f=png)

Medium

 ![Tag size small](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F50c7253520cfcd235ce05dd5c54ddc2f63ea25a0.BSCK7_VN.webp&w=3136&h=880&f=png)

Small

 ![Tag size extra small](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F050c4c332b79f8200fad7e83e66cf963637b7d18.C9LaNSWs.webp&w=3136&h=880&f=png)

Extra small

* * *

## Accessibility

### Tag interaction states

By default, tags have no interaction states and are static elements. If optional dismissibility is enabled, hover and focus states will also be enabled on the entire tag container.

Because interaction tags always have available actions, their interaction states are always enabled.

### Truncation

Don’t truncate tag content. It’s important for people to understand at a glance what the tag represents so they can know how to interact with it.

 ![Tag truncation](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F3e7191a20de6dcc2457a5277260629c42fa7efcc.BlvNKW7G.webp&w=3136&h=880&f=png)

* * *

## Content

### Tag text and validation

Minimally, tags require text content. You should never have to create the text string in tags. In most cases, tag content comes from an entry in a back-end database that matches the information someone enters.

Sometimes, what someone enters won’t match anything in the back-end database. In these cases, the tag can display the input exactly. For example, an external email address may not be in the back-end database.

### Show the most important info

Tags can include primary and secondary content. Make sure tags display relevant information. For example, if someone starts a chat by entering an alias in the search bar, the tag that displays should be the recipient’s name, not their alias.

 ![Using the tag for the main info](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F2365c3f43f667500110467a2e8c7684adc6ef56a.CtztXcfz.webp&w=1456&h=880&f=png)

Use the tag for the main info

 ![Using the tag for irrelevant info](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F4f839e5b46a7490fb287c0da1cd2a6636dd1a633.HrFdHJvC.webp&w=1456&h=880&f=png)

Irrelevant info in tags makes them hard to scan
