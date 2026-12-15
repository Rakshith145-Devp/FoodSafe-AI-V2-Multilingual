export interface SampleLabel {
  id: string;
  name: string;
  text: string;
  note: string;
}

export const SAMPLES: SampleLabel[] = [
  {
    id: 'cookies',
    name: 'Choco Chip Cookies',
    note: 'Contains declared milk, wheat and may-contain nuts — good for testing a milk + gluten profile.',
    text: 'CHOCO CHIP COOKIES\nBaked Snack Co.\n\nINGREDIENTS: Wheat flour, sugar, chocolate chips (18%) (sugar, cocoa mass, milk solids, emulsifier soya lecithin E322), butter (milk), vegetable oil, glucose syrup, raising agents (E503, E500), salt, natural flavouring.\n\nCONTAINS: WHEAT, MILK.\nMAY ALSO CONTAIN: PEANUTS AND TREE NUTS.\n\nNutrition per 100 g: Energy 2010 kJ, Fat 21.8 g, of which sugars 31.4 g, Salt 0.62 g.\nBest before: 14 Mar 2026.\nStore in a cool dry place.',
  },
  {
    id: 'protein-bar',
    name: 'Peanut Crunch Bar',
    note: 'Peanuts are declared outright — should be a red result for any peanut-allergic user.',
    text: 'PEANUT CRUNCH PROTEIN BAR\nPeakFuel Nutrition\n\nINGREDIENTS: Peanuts (28%), protein blend (soy protein isolate, whey protein concentrate (milk)), milk chocolate (sugar, cocoa butter, milk solids), invert sugar syrup, rice crispies, humectant glycerol E422, salt, flavouring.\n\nALLERGEN ADVICE: Contains peanuts, milk and soy. Made in a factory that handles wheat.\n\nNutrition per 100 g: Energy 1760 kJ, of which sugars 24.8 g, Salt 0.55 g.\nExpiry: 2026-09-30.\n',
  },
  {
    id: 'soup',
    name: 'Instant Tomato Soup',
    note: 'Hidden salt and MSG — designed to test the hypertension warning.',
    text: 'INSTANT CREAMY TOMATO SOUP\nWarmCup Foods\n\nINGREDIENTS: Tomato powder (34%), corn starch, cream powder (milk), sugar, onion powder, salt (2.1%), flavour enhancer monosodium glutamate E621, yeast extract, sunflower oil, spices, citric acid E330.\n\nALLERGENS: Contains milk. May contain traces of wheat due to shared equipment.\n\nNutrition per 100 g prepared: of which sugars 5.8 g, Salt 1.15 g.\nBest before 05 Jan 2027.\n',
  },
  {
    id: 'cereal',
    name: 'Honey Flakes Cereal',
    note: 'High sugar plus gluten sources — tests the diabetes warning and vegan conflict.',
    text: 'HONEY FLAKES BREAKFAST CEREAL\nGoldenMorn Ltd\n\nINGREDIENTS: Cereal grains (58%) (wheat, oat flour, barley malt extract), sugar, honey (12%), glucose syrup, sunflower oil, salt, colour E102, antioxidant E306.\n\nCONTAINS: WHEAT AND OATS.\n\nNutrition per 100 g: of which sugars 33.9 g, Salt 0.3 g.\nBest before 22 Aug 2027.\n',
  },
  {
    id: 'crisps',
    name: 'Salted Potato Crisps',
    note: 'Expired date plus high sodium — tests expiry and blood-pressure warnings together.',
    text: 'CLASSIC SALTED POTATO CRISPS\nCrunchField Snacks\n\nINGREDIENTS: Potatoes, sunflower oil, salt (1.8%), flavouring, preservative sodium benzoate E211.\n\nALLERGENS: None declared. Made in a facility that also processes milk products.\n\nNutrition per 100 g: of which sugars 0.4 g, Salt 1.8 g.\nBest before 12 Nov 2025.\n',
  },
  {
    id: 'soy-sauce',
    name: 'Light Soy Sauce',
    note: 'Soy and wheat declared, very high salt — a good all-round test case.',
    text: 'LIGHT SOY SAUCE\nOrientHouse\n\nINGREDIENTS: Water, soybeans (22%), wheat flour, salt (14%), glucose-fructose syrup, preservative E202, flavour enhancer E621.\n\nCONTAINS: SOY AND WHEAT (GLUTEN).\n\nNutrition per 100 ml: of which sugars 6.2 g, Salt 14.1 g.\nBest before 30 Jun 2027.\n',
  },
];
