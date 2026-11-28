#!/usr/bin/env python3
"""
Discord Hub - Python Math Engine
Uses SymPy for symbolic mathematics and solving
"""

import json
import sys
from sympy import symbols, solve, simplify, factor, expand, log, exp, sqrt
from sympy.parsing.sympy_parser import parse_expr, standard_transformations, implicit_multiplication_application
from sympy.calculus.util import continuous_domain

class MathEngine:
    """Symbolic mathematics engine using SymPy"""
    
    def __init__(self):
        self.transformations = (standard_transformations + (implicit_multiplication_application,))
    
    def solve_equation(self, equation_str: str) -> dict:
        """Solve an equation for x"""
        try:
            x = symbols('x')
            # Parse equation (can be in form "x^2 + 5x + 6 = 0" or "x^2 + 5x + 6")
            equation_str = equation_str.replace('=', '-(')  if '=' in equation_str else equation_str
            if '=(' in equation_str:
                equation_str = equation_str.replace('=(', '-(')
                equation_str += ')'
            
            expr = parse_expr(equation_str, transformations=self.transformations, local_dict={'x': x})
            solutions = solve(expr, x)
            
            return {
                "original": equation_str,
                "solutions": [str(sol) for sol in solutions],
                "steps": [
                    f"Expression: {expr}",
                    f"Solving for x",
                    f"Solutions: {solutions}"
                ],
                "verified": True
            }
        except Exception as e:
            return {"error": str(e), "verified": False}
    
    def simplify_expression(self, expression_str: str) -> dict:
        """Simplify a mathematical expression"""
        try:
            expr = parse_expr(expression_str, transformations=self.transformations)
            simplified = simplify(expr)
            
            return {
                "original": expression_str,
                "simplified": str(simplified),
                "steps": [
                    f"Original: {expr}",
                    f"Simplified: {simplified}"
                ],
                "verified": True
            }
        except Exception as e:
            return {"error": str(e), "verified": False}
    
    def factor_expression(self, expression_str: str) -> dict:
        """Factor a polynomial expression"""
        try:
            expr = parse_expr(expression_str, transformations=self.transformations)
            factored = factor(expr)
            
            return {
                "original": expression_str,
                "factored": str(factored),
                "steps": [
                    f"Original: {expr}",
                    f"Factored: {factored}"
                ],
                "verified": True
            }
        except Exception as e:
            return {"error": str(e), "verified": False}
    
    def expand_expression(self, expression_str: str) -> dict:
        """Expand a factored expression"""
        try:
            expr = parse_expr(expression_str, transformations=self.transformations)
            expanded = expand(expr)
            
            return {
                "original": expression_str,
                "expanded": str(expanded),
                "steps": [
                    f"Original: {expr}",
                    f"Expanded: {expanded}"
                ],
                "verified": True
            }
        except Exception as e:
            return {"error": str(e), "verified": False}
    
    def logarithmic_scale(self, value: float, base: float = 10) -> dict:
        """Calculate logarithmic scale"""
        try:
            if value <= 0:
                return {"error": "Value must be positive for logarithm", "verified": False}
            
            if base <= 0 or base == 1:
                return {"error": "Base must be positive and not equal to 1", "verified": False}
            
            log_val = float(log(value, base))
            
            return {
                "original": f"log_{base}({value})",
                "result": round(log_val, 4),
                "steps": [
                    f"log_{base}({value}) = ln({value}) / ln({base})",
                    f"= {float(log(value)):.4f} / {float(log(base)):.4f}",
                    f"= {log_val:.4f}"
                ],
                "verified": True
            }
        except Exception as e:
            return {"error": str(e), "verified": False}
    
    def derivative(self, expression_str: str, variable: str = 'x') -> dict:
        """Calculate derivative of expression"""
        try:
            var = symbols(variable)
            expr = parse_expr(expression_str, transformations=self.transformations, local_dict={variable: var})
            deriv = expr.diff(var)
            
            return {
                "original": expression_str,
                "derivative": str(deriv),
                "variable": variable,
                "steps": [
                    f"f({variable}) = {expr}",
                    f"f'({variable}) = {deriv}"
                ],
                "verified": True
            }
        except Exception as e:
            return {"error": str(e), "verified": False}
    
    def process_request(self, request: dict) -> dict:
        """Process a request and return result"""
        operation = request.get('operation', 'solve')
        expression = request.get('expression', '')
        base = request.get('base', 10)
        variable = request.get('variable', 'x')
        
        if operation == 'solve':
            return self.solve_equation(expression)
        elif operation == 'simplify':
            return self.simplify_expression(expression)
        elif operation == 'factor':
            return self.factor_expression(expression)
        elif operation == 'expand':
            return self.expand_expression(expression)
        elif operation == 'logarithmic':
            return self.logarithmic_scale(float(expression), base)
        elif operation == 'derivative':
            return self.derivative(expression, variable)
        else:
            return {"error": f"Unknown operation: {operation}", "verified": False}

def main():
    """Main entry point - read JSON from stdin"""
    engine = MathEngine()
    
    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            
            try:
                request = json.loads(line)
                result = engine.process_request(request)
                print(json.dumps(result))
            except json.JSONDecodeError as e:
                print(json.dumps({"error": f"Invalid JSON: {e}", "verified": False}))
            except Exception as e:
                print(json.dumps({"error": f"Processing error: {e}", "verified": False}))
    except KeyboardInterrupt:
        pass
    except Exception as e:
        print(json.dumps({"error": f"Fatal error: {e}", "verified": False}))

if __name__ == '__main__':
    main()
