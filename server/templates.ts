export interface Template {
  id: string
  name: string
  description: string
  mainFile: string
  files: Record<string, string>
}

const refs = `@article{vaswani2017attention,
  title   = {Attention Is All You Need},
  author  = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki and Uszkoreit, Jakob and Jones, Llion and Gomez, Aidan N. and Kaiser, {\\L}ukasz and Polosukhin, Illia},
  journal = {Advances in Neural Information Processing Systems},
  volume  = {30},
  year    = {2017}
}

@article{einstein1905,
  title   = {Zur Elektrodynamik bewegter K{\\"o}rper},
  author  = {Einstein, Albert},
  journal = {Annalen der Physik},
  volume  = {322},
  number  = {10},
  pages   = {891--921},
  year    = {1905}
}
`

export const TEMPLATES: Template[] = [
  {
    id: 'article',
    name: 'Article',
    description: 'A simple article with sections, math and a bibliography.',
    mainFile: 'main.tex',
    files: {
      'main.tex': `\\documentclass[11pt]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage{amsmath,amssymb,amsthm}
\\usepackage{graphicx}
\\usepackage{hyperref}

\\title{{{TITLE}}}
\\author{Your Name}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
Write a short summary of your work here.
\\end{abstract}

\\section{Introduction}
\\label{sec:intro}
Start writing here. Ask the AI to draft, revise or explain anything: it sees the whole project.
Transformers~\\cite{vaswani2017attention} changed sequence modelling.

\\section{Method}
\\label{sec:method}
The energy of a body at rest is
\\begin{equation}
  E = mc^2,
  \\label{eq:energy}
\\end{equation}
as shown in~\\cite{einstein1905}. See Section~\\ref{sec:intro} and Equation~\\eqref{eq:energy}.

\\section{Conclusion}
Summarize your findings.

\\bibliographystyle{plain}
\\bibliography{references}

\\end{document}
`,
      'references.bib': refs,
    },
  },
  {
    id: 'paper',
    name: 'Research paper (two-column)',
    description: 'Conference-style two-column paper with abstract, figures and references.',
    mainFile: 'main.tex',
    files: {
      'main.tex': `\\documentclass[10pt,twocolumn]{article}
\\usepackage[margin=0.75in]{geometry}
\\usepackage{amsmath,amssymb}
\\usepackage{graphicx}
\\usepackage{booktabs}
\\usepackage{tikz}
\\usepackage[hidelinks]{hyperref}

\\title{\\textbf{{{TITLE}}}}
\\author{First Author\\thanks{Affiliation} \\and Second Author}
\\date{}

\\begin{document}
\\maketitle

\\begin{abstract}
We present \\dots
\\end{abstract}

\\input{sections/introduction}
\\input{sections/method}

\\section{Experiments}
\\begin{table}[t]
  \\centering
  \\begin{tabular}{lcc}
    \\toprule
    Method & Accuracy & F1 \\\\
    \\midrule
    Baseline & 71.2 & 68.4 \\\\
    Ours     & \\textbf{78.9} & \\textbf{76.1} \\\\
    \\bottomrule
  \\end{tabular}
  \\caption{Main results.}
  \\label{tab:results}
\\end{table}

Table~\\ref{tab:results} summarizes the results.

\\section{Conclusion}
\\dots

\\bibliographystyle{plain}
\\bibliography{references}
\\end{document}
`,
      'sections/introduction.tex': `\\section{Introduction}
\\label{sec:intro}
Motivate the problem. Prior work~\\cite{vaswani2017attention} \\dots
`,
      'sections/method.tex': `\\section{Method}
\\label{sec:method}
\\begin{figure}[t]
  \\centering
  \\begin{tikzpicture}[node distance=1.6cm, every node/.style={draw, rounded corners, minimum width=1.6cm}]
    \\node (a) {Input};
    \\node (b) [right of=a, xshift=0.6cm] {Model};
    \\node (c) [right of=b, xshift=0.6cm] {Output};
    \\draw[->] (a) -- (b);
    \\draw[->] (b) -- (c);
  \\end{tikzpicture}
  \\caption{Overview of the approach.}
  \\label{fig:overview}
\\end{figure}
We minimize
\\begin{equation}
  \\mathcal{L}(\\theta) = -\\sum_{i=1}^{N} \\log p_\\theta(y_i \\mid x_i).
\\end{equation}
`,
      'references.bib': refs,
    },
  },
  {
    id: 'beamer',
    name: 'Presentation (Beamer)',
    description: 'Slides for a talk.',
    mainFile: 'main.tex',
    files: {
      'main.tex': `\\documentclass{beamer}
\\usetheme{metropolis}
\\usepackage{amsmath}

\\title{{{TITLE}}}
\\author{Your Name}
\\institute{Your Institution}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{frame}{Outline}
  \\tableofcontents
\\end{frame}

\\section{Motivation}
\\begin{frame}{Why this matters}
  \\begin{itemize}
    \\item First point
    \\item Second point
  \\end{itemize}
\\end{frame}

\\section{Results}
\\begin{frame}{Key equation}
  \\[ \\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0} \\]
\\end{frame}

\\end{document}
`,
    },
  },
  {
    id: 'thesis',
    name: 'Thesis / report',
    description: 'Chapters, table of contents and front matter.',
    mainFile: 'main.tex',
    files: {
      'main.tex': `\\documentclass[12pt,oneside]{report}
\\usepackage[margin=1in]{geometry}
\\usepackage{amsmath,amssymb,amsthm}
\\usepackage{graphicx}
\\usepackage[hidelinks]{hyperref}
\\newtheorem{theorem}{Theorem}[chapter]

\\title{{{TITLE}}}
\\author{Your Name}

\\begin{document}
\\maketitle
\\begin{abstract}
Abstract of the thesis.
\\end{abstract}
\\tableofcontents

\\include{chapters/introduction}
\\include{chapters/background}

\\bibliographystyle{plain}
\\bibliography{references}
\\end{document}
`,
      'chapters/introduction.tex': `\\chapter{Introduction}
\\label{ch:intro}
This thesis studies \\dots
`,
      'chapters/background.tex': `\\chapter{Background}
\\label{ch:background}
\\begin{theorem}
For every $\\epsilon > 0$ there exists $\\delta > 0$ such that \\dots
\\end{theorem}
Related work includes~\\cite{vaswani2017attention}.
`,
      'references.bib': refs,
    },
  },
  {
    id: 'letter',
    name: 'Letter',
    description: 'A formal letter, e.g. a cover letter for a submission.',
    mainFile: 'main.tex',
    files: {
      'main.tex': `\\documentclass[11pt]{letter}
\\usepackage[margin=1in]{geometry}
\\signature{Your Name}
\\address{Your Institution \\\\ City, Country}
\\begin{document}
\\begin{letter}{Editor \\\\ Journal Name}
\\opening{Dear Editor,}
We are pleased to submit our manuscript, \`\`{{TITLE}}'', for consideration \\dots
\\closing{Sincerely,}
\\end{letter}
\\end{document}
`,
    },
  },
  {
    id: 'blank',
    name: 'Blank',
    description: 'An empty document.',
    mainFile: 'main.tex',
    files: {
      'main.tex': `\\documentclass{article}
\\begin{document}

\\end{document}
`,
    },
  },
]
