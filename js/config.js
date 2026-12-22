// Things I expect to change by hand live here, so I don't have to dig through app.js.

const CONFIG = {
  // Header photo. Drop an image into images/ and put its path here, e.g. "images/header.jpg".
  // Leave it empty for the plain blue title band.
  HEADER_PHOTO: "",
  HEADER_PHOTO_CREDIT: "",   // e.g. "Photo: Jane Doe"

  // Contact line in the footer. Leave empty to hide it.
  CONTACT_EMAIL: "",

  // Partner institutions. Add a logo file to images/partners/ and set `logo` to its path.
  // Entries without a logo show the name on its own until I have the file.
  PARTNERS: [
    { name: "University of California, Los Angeles", logo: "", url: "" },
    { name: "California Academy of Sciences", logo: "", url: "" },
    { name: "The Nature Conservancy", logo: "", url: "" },
    { name: "Sunflower Star Laboratory", logo: "", url: "" },
    { name: "Stanford University", logo: "", url: "" },
    { name: "Cal Poly Humboldt", logo: "", url: "" },
    { name: "NOAA PMEL OMICS", logo: "", url: "" }
  ]
};
