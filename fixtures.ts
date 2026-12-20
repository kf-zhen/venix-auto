/** A made-up job in the shape of Greenhouse's job board API (`/v1/boards/:board/jobs/:id?questions=true`). */
export const acmeJob = () => ({
  absolute_url: "https://job-boards.greenhouse.io/acme/jobs/4012345",
  id: 4012345,
  title: "Senior Robot Wrangler",
  company_name: "Acme Robotics",
  location: { name: "Springfield, IL" },
  content: "&lt;h2&gt;About Acme&lt;/h2&gt;&lt;p&gt;We build robots &amp;amp; more.&lt;/p&gt;",
  questions: [
    { label: "First Name", required: true, description: null, fields: [{ name: "first_name", type: "input_text", values: [] }] },
    {
      label: "Resume/CV",
      required: true,
      description: null,
      fields: [
        { name: "resume", type: "input_file", values: [] },
        { name: "resume_text", type: "textarea", values: [] },
      ],
    },
    {
      label: "Are you open to relocation?",
      required: true,
      description: "<p>Our office is in <em>Springfield</em>.</p>",
      fields: [
        {
          name: "question_801",
          type: "multi_value_single_select",
          values: [
            { label: "Yes", value: 1 },
            { label: "No", value: 0 },
          ],
        },
      ],
    },
    { label: "Why Acme?", required: false, description: null, fields: [{ name: "question_802", type: "textarea", values: [] }] },
  ],
  location_questions: [
    { label: "Latitude", required: true, description: null, fields: [{ name: "latitude", type: "input_hidden", values: [] }] },
    { label: "Location", required: true, description: null, fields: [{ name: "location", type: "input_text", values: [] }] },
  ],
  compliance: [
    {
      type: "eeoc",
      description: "&lt;p&gt;Voluntary.&lt;/p&gt;",
      questions: [
        {
          label: "VeteranStatus",
          required: false,
          fields: [
            {
              name: "veteran_status",
              type: "multi_value_single_select",
              values: [
                { label: "I am not a protected veteran", value: "1" },
                { label: "I don't wish to answer", value: "3" },
              ],
            },
          ],
        },
      ],
    },
  ],
  demographic_questions: {
    header: "Voluntary Self Identification",
    description: "<p>Optional.</p>",
    questions: [
      {
        id: 901,
        label: "Race and Ethnicity",
        required: true,
        type: "multi_value_multi_select",
        answer_options: [
          { id: 9011, label: "Asian", free_form: false, decline_to_answer: false },
          { id: 9012, label: "I don't wish to answer", free_form: false, decline_to_answer: true },
        ],
      },
    ],
  },
});
